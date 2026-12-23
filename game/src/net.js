// SUPERMARKET GRAND PRIX — online multiplayer protocol + PeerJS transport.
// Host-authoritative: host simulates everyone, guest sends inputs only and
// corrects its local prediction from host snapshots. The guest can never
// send positions/cart/times, so there is nothing worth forging on the wire.
//
// Pure protocol half (room codes, encode/decode/validate, snapshot apply)
// has zero dependencies and no DOM access: it runs in node for tests.
// Transport half (loadPeerJS/hostRoom/joinRoom) is browser-only and every
// entry point guards `typeof window`; offline / CDN failure only rejects
// the online path, single-player never touches this file's transport.
(function (root) {
'use strict';

const VERSION = 1;
const PEERJS_CDN = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const CONNECT_TIMEOUT_MS = 15000;  // load + signalling + data channel
const PING_MS = 5000;              // heartbeat cadence once connected
const SILENCE_MS = 15000;          // no valid message this long => peer gone

// ---------- small helpers ----------
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v, dflt) => Number.isFinite(v) ? v : dflt;
// round for the wire: full float64 positions triple snapshot size for
// sub-pixel precision nobody can see at 10 Hz correction
const r2 = v => Math.round(v * 100) / 100;
const r3 = v => Math.round(v * 1000) / 1000;
const bool = v => v === true || v === 1; // "false"/"yes" strings are not input
const seqOf = v => Number.isFinite(v) ? (Math.floor(v) >>> 0) : 0;
function angLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  let out = (a + d * t) % (Math.PI * 2); // keep in sim's normalized range
  if (out > Math.PI) out -= Math.PI * 2;
  if (out < -Math.PI) out += Math.PI * 2;
  return out;
}

// ---------- room codes ----------
// No 0/O, 1/I/L: codes get read aloud / typed from a screenshot.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 6;

function genRoomCode() {
  let out = '';
  const cryptoObj = typeof crypto !== 'undefined' ? crypto : null;
  if (cryptoObj && cryptoObj.getRandomValues) {
    const buf = new Uint8Array(CODE_LEN * 2);
    cryptoObj.getRandomValues(buf);
    // rejection-sample so every letter is equally likely (31 does not
    // divide 256; plain % would bias toward the front of the alphabet)
    let i = 0;
    while (out.length < CODE_LEN) {
      if (i >= buf.length) cryptoObj.getRandomValues(buf), i = 0;
      const b = buf[i++];
      if (b < 248) out += CODE_ALPHABET[b % CODE_ALPHABET.length]; // 248 = 31*8
    }
  } else {
    for (let i = 0; i < CODE_LEN; i++)
      out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

// Accepts what a human types: any case, stray spaces/hyphens.
function normalizeRoomCode(s) {
  if (typeof s !== 'string') return null;
  const c = s.toUpperCase().replace(/[\s-]+/g, '');
  return c.length === CODE_LEN && [...c].every(ch => CODE_ALPHABET.includes(ch)) ? c : null;
}
function validRoomCode(s) { return normalizeRoomCode(s) !== null; }
// PeerJS cloud ids are one global namespace; the prefix keeps our rooms
// from colliding with every other PeerJS demo on earth. Returns null for
// an invalid code instead of minting an id nobody can join.
function peerIdFor(code) {
  const c = normalizeRoomCode(code);
  return c ? 'sgp-' + c.toLowerCase() : null;
}

// ---------- input messages (guest -> host, ~every 50 ms) ----------
// Everything is clamped on BOTH ends: encode so an honest client never
// sends junk, decode so a modified client gains nothing — steer beyond
// +-1, throttle beyond 1, NaN, string booleans all land inside the same
// envelope the local keyboard produces.
function cleanInput(inp) {
  inp = isObj(inp) ? inp : {};
  const left = bool(inp.left), right = bool(inp.right);
  let steer = Number.isFinite(inp.steer) ? clamp(inp.steer, -1, 1)
    : (left ? -1 : 0) + (right ? 1 : 0);
  const analog = v => typeof v === 'number'
    ? (Number.isFinite(v) ? clamp(v, 0, 1) : 0) : (bool(v) ? 1 : 0);
  return {
    steer: r3(steer),
    up: r3(analog(inp.up)), down: r3(analog(inp.down)),
    drift: bool(inp.drift), item: bool(inp.item), drop: bool(inp.drop),
    reset: bool(inp.reset), left, right,
  };
}
function encodeInput(inp, seq) {
  return Object.assign({ v: VERSION, t: 'input', seq: seqOf(seq) }, cleanInput(inp));
}
// Returns a plain input object ready for stepRace input.humans[1]
// (extra `seq` field is ignored by sim), or null if not an input message.
function decodeInput(msg) {
  if (!isObj(msg) || msg.v !== VERSION || msg.t !== 'input') return null;
  return Object.assign({ seq: seqOf(msg.seq) }, cleanInput(msg));
}

// ---------- start message (host -> guest, once per race) ----------
function encodeStart(opts) {
  opts = isObj(opts) ? opts : {};
  const msg = {
    v: VERSION, t: 'start',
    trackIdx: Number.isFinite(opts.trackIdx) ? clamp(Math.floor(opts.trackIdx), 0, 63) : 0,
    seed: Number.isFinite(opts.seed) ? (Math.floor(opts.seed) >>> 0) : 12345,
  };
  if (Number.isFinite(opts.laps)) msg.laps = clamp(Math.floor(opts.laps), 1, 9);
  if (Number.isFinite(opts.countdown)) msg.countdown = clamp(opts.countdown, 0, 10);
  return msg;
}
function decodeStart(msg) {
  if (!isObj(msg) || msg.v !== VERSION || msg.t !== 'start') return null;
  if (!Number.isInteger(msg.trackIdx) || msg.trackIdx < 0 || msg.trackIdx > 63) return null;
  if (!Number.isInteger(msg.seed) || msg.seed < 0 || msg.seed > 4294967295) return null;
  const out = { trackIdx: msg.trackIdx, seed: msg.seed };
  if (msg.laps !== undefined) {
    if (!Number.isInteger(msg.laps) || msg.laps < 1 || msg.laps > 9) return null;
    out.laps = msg.laps;
  }
  if (msg.countdown !== undefined) {
    if (!Number.isFinite(msg.countdown) || msg.countdown < 0 || msg.countdown > 10) return null;
    out.countdown = msg.countdown;
  }
  return out;
}

// ---------- hello / bye / ping / pong ----------
function encodeHello(role) {
  return { v: VERSION, t: 'hello', role: role === 'host' ? 'host' : 'guest' };
}
function encodeBye(reason) {
  return { v: VERSION, t: 'bye',
    reason: typeof reason === 'string' ? reason.slice(0, 40) : '' };
}
function encodePing(seq) { return { v: VERSION, t: 'ping', seq: seqOf(seq) }; }
function encodePong(seq) { return { v: VERSION, t: 'pong', seq: seqOf(seq) }; }

// ---------- snapshot (host -> guest, ~every 100 ms) ----------
// Karts travel as named-field objects (debuggable in devtools, still only
// a few KB); pickups/boxes/slicks as tuples because there are dozens.
// Identity fields (idx/name/color/skill/isPlayer) are NOT sent: the guest
// may map host kart1 onto its local kart0 (swap01) and keeps its own
// identity/appearance while taking host physics + hard state.
const ITEM_IDS = ['coupon', 'peel', 'freezer', 'shield'];
const MAX_GID = 23; // sim GROCERIES length - 1; ids outside are corrupt

function cleanIdList(arr, cap) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const id of arr) {
    if (Number.isInteger(id) && id >= 0 && id <= MAX_GID) out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}
function encodeKart(k) {
  k = isObj(k) ? k : {};
  const got = k.got && typeof k.got[Symbol.iterator] === 'function'
    ? cleanIdList([...k.got], 24) : cleanIdList(k.got, 24);
  return {
    x: r2(fin(k.x, 0)), y: r2(fin(k.y, 0)), angle: r3(fin(k.angle, 0)),
    vx: r2(fin(k.vx, 0)), vy: r2(fin(k.vy, 0)), speed: r2(fin(k.speed, 0)),
    wp: Number.isFinite(k.wp) ? Math.floor(k.wp) : 0,
    lap: Number.isFinite(k.lap) ? Math.floor(k.lap) : 1,
    progress: r3(fin(k.progress, 0)),
    finished: !!k.finished, finishTime: r3(fin(k.finishTime, 0)),
    cart: cleanIdList(k.cart, 128), kg: r2(fin(k.kg, 0)), got,
    item: ITEM_IDS.includes(k.item) ? k.item : null,
    boost: r3(fin(k.boost, 0)), chill: r3(fin(k.chill, 0)),
    shield: r3(fin(k.shield, 0)), spin: r3(fin(k.spin, 0)),
    drift: r3(fin(k.drift, 0)), driftTime: r2(fin(k.driftTime, 0)),
    driftCharge: r3(fin(k.driftCharge, 0)), off: !!k.off,
    aiLat: r2(fin(k.aiLat, 0)), aiErr: r3(fin(k.aiErr, 0)),
    listDoneAt: r3(fin(k.listDoneAt, 0)),
    warnedLap: Number.isFinite(k.warnedLap) ? Math.floor(k.warnedLap) : 0,
    contact: Number.isFinite(k.contact) ? Math.floor(k.contact) : 0,
    stuck: r3(fin(k.stuck, 0)), reverseT: r3(fin(k.reverseT, 0)),
    bestProgress: r3(fin(k.bestProgress, -99)),
    lastProgressT: r3(fin(k.lastProgressT, 0)),
    wrongWay: !!k.wrongWay, wrongWarned: !!k.wrongWarned,
    resetCd: r3(fin(k.resetCd, 0)), dropCd: r3(fin(k.dropCd, 0)),
    contactCd: r3(fin(k.contactCd, 0)), boxCd: r3(fin(k.boxCd, 0)),
    grace: r3(fin(k.grace, 0)), boxRearm: !!k.boxRearm,
    boxRearmAt: (Array.isArray(k.boxRearmAt) ? k.boxRearmAt : [])
      .filter(q => q && Number.isFinite(q.x) && Number.isFinite(q.y))
      .slice(0, 40).map(q => [r2(q.x), r2(q.y)]),
    itemHeldT: r3(fin(k.itemHeldT, 0)),
    fullWarnAt: r3(fin(k.fullWarnAt, -99)), itemWarnAt: r3(fin(k.itemWarnAt, -99)),
    boxWarnAt: r3(fin(k.boxWarnAt, -99)),
    position: Number.isFinite(k.position) ? clamp(Math.floor(k.position), 1, 8) : 8,
  };
}
// pickup tuple: [gid,x,y,taken,respawn,dropped,life,seg,rearmKart,rearmMask]
// Dropped groceries are appended/spliced at runtime, so index-based diffs
// against the seeded layout would desync — the whole array travels.
function encodePickup(q) {
  q = isObj(q) ? q : {};
  return [
    Number.isInteger(q.gid) ? q.gid : 0, r2(fin(q.x, 0)), r2(fin(q.y, 0)),
    q.taken ? 1 : 0, r3(fin(q.respawn, 0)), q.dropped ? 1 : 0,
    q.dropped ? r3(fin(q.life, 30)) : 0,
    Number.isFinite(q.seg) ? Math.floor(q.seg) : 0,
    Number.isInteger(q.rearmKart) ? q.rearmKart : -1,
    Number.isInteger(q.rearmMask) ? q.rearmMask & 255 : 0,
  ];
}
// box tuple: [x,y,taken,respawn,seg]
function encodeBox(q) {
  q = isObj(q) ? q : {};
  return [r2(fin(q.x, 0)), r2(fin(q.y, 0)), q.taken ? 1 : 0,
    r3(fin(q.respawn, 0)), Number.isFinite(q.seg) ? Math.floor(q.seg) : 0];
}
// slick tuple: [x,y,owner,life,age,ownerClear,seg]
function encodeSlick(q) {
  q = isObj(q) ? q : {};
  return [r2(fin(q.x, 0)), r2(fin(q.y, 0)),
    Number.isInteger(q.owner) ? q.owner : 0, r3(fin(q.life, 0)),
    r3(fin(q.age, 0)), q.ownerClear ? 1 : 0,
    Number.isFinite(q.seg) ? Math.floor(q.seg) : 0];
}
function encodeEvent(e) {
  if (!isObj(e) || typeof e.type !== 'string') return null;
  const out = { type: e.type.slice(0, 32) };
  for (const f of ['kart', 'owner', 'gid', 'lap', 'missing', 'hits', 'targets'])
    if (Number.isFinite(e[f])) out[f] = Math.floor(e[f]);
  for (const f of ['kg', 'time', 'charge'])
    if (Number.isFinite(e[f])) out[f] = r3(e[f]);
  if (ITEM_IDS.includes(e.item)) out.item = e.item;
  if (e.listItem) out.listItem = true;
  if (e.manual) out.manual = true;
  if (Array.isArray(e.swapped)) out.swapped = cleanIdList(e.swapped, 16);
  return out;
}

function encodeSnapshot(race, seq) {
  race = isObj(race) ? race : {};
  return {
    v: VERSION, t: 'snap', seq: seqOf(seq),
    trackIdx: Number.isFinite(race.trackIdx) ? Math.floor(race.trackIdx) : 0,
    laps: Number.isFinite(race.laps) ? Math.floor(race.laps) : 3,
    list: cleanIdList(race.list, 24),
    time: r3(fin(race.time, 0)),
    elapsed: r3(fin(race._elapsed, fin(race.time, 0))),
    countdown: r3(fin(race.countdown, 0)),
    started: !!race.started,
    rngState: Number.isFinite(race.rngState) ? (race.rngState >>> 0) : 0,
    karts: (Array.isArray(race.karts) ? race.karts : []).slice(0, 8).map(encodeKart),
    pickups: (Array.isArray(race.pickups) ? race.pickups : []).slice(0, 96).map(encodePickup),
    boxes: (Array.isArray(race.boxes) ? race.boxes : []).slice(0, 40).map(encodeBox),
    slicks: (Array.isArray(race.slicks) ? race.slicks : []).slice(0, 24).map(encodeSlick),
    events: (Array.isArray(race.events) ? race.events : []).slice(0, 24)
      .map(encodeEvent).filter(Boolean),
  };
}

// --- snapshot validation: full check BEFORE any mutation, so a corrupt or
// forged snapshot is dropped whole instead of half-applied. Bounds mirror
// sim's own sanitize caps; anything outside is not a real race state.
const numIn = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
const intIn = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
function validKart(k) {
  if (!isObj(k)) return false;
  return numIn(k.x, -2000, 4000) && numIn(k.y, -2000, 4000) &&
    numIn(k.angle, -100, 100) && numIn(k.vx, -1500, 1500) &&
    numIn(k.vy, -1500, 1500) && numIn(k.speed, -1500, 1500) &&
    intIn(k.wp, 0, 1000) && intIn(k.lap, 1, 99) &&
    numIn(k.progress, -10, 20000) && typeof k.finished === 'boolean' &&
    numIn(k.finishTime, 0, 3600) && numIn(k.kg, 0, 40) &&
    Array.isArray(k.cart) && k.cart.length <= 128 &&
    k.cart.every(id => intIn(id, 0, MAX_GID)) &&
    Array.isArray(k.got) && k.got.length <= 24 &&
    k.got.every(id => intIn(id, 0, MAX_GID)) &&
    (k.item === null || ITEM_IDS.includes(k.item)) &&
    numIn(k.boost, 0, 3) && numIn(k.chill, 0, 3) && numIn(k.shield, 0, 9) &&
    numIn(k.spin, 0, 2) && numIn(k.drift, 0, 1) && numIn(k.driftTime, 0, 3600) &&
    numIn(k.driftCharge, 0, 6) && typeof k.off === 'boolean' &&
    numIn(k.aiLat, -100, 100) && numIn(k.aiErr, -100, 100) &&
    numIn(k.listDoneAt, 0, 3600) && intIn(k.warnedLap, 0, 99) &&
    intIn(k.contact, 0, 999) && numIn(k.stuck, 0, 11) &&
    numIn(k.reverseT, 0, 2) && numIn(k.bestProgress, -1000, 20000) &&
    numIn(k.lastProgressT, 0, 7200) && typeof k.wrongWay === 'boolean' &&
    typeof k.wrongWarned === 'boolean' && numIn(k.resetCd, 0, 9) &&
    numIn(k.dropCd, 0, 2) && numIn(k.contactCd, 0, 2) &&
    numIn(k.boxCd, 0, 15) && numIn(k.grace, 0, 3) &&
    typeof k.boxRearm === 'boolean' && Array.isArray(k.boxRearmAt) &&
    k.boxRearmAt.length <= 40 &&
    k.boxRearmAt.every(q => Array.isArray(q) && q.length === 2 &&
      numIn(q[0], -2000, 4000) && numIn(q[1], -2000, 4000)) &&
    numIn(k.itemHeldT, 0, 15) && numIn(k.fullWarnAt, -100, 7200) &&
    numIn(k.itemWarnAt, -100, 7200) && numIn(k.boxWarnAt, -100, 7200) &&
    intIn(k.position, 1, 8);
}
function validSnapshot(s) {
  if (!isObj(s) || s.v !== VERSION || s.t !== 'snap') return false;
  if (!intIn(s.trackIdx, 0, 63) || !intIn(s.laps, 1, 9)) return false;
  if (!Array.isArray(s.list) || s.list.length > 24 ||
      !s.list.every(id => intIn(id, 0, MAX_GID))) return false;
  if (!numIn(s.time, 0, 3600) || !numIn(s.elapsed, 0, 7200) ||
      !numIn(s.countdown, 0, 10) || typeof s.started !== 'boolean') return false;
  if (!Array.isArray(s.karts) || s.karts.length !== 8 || !s.karts.every(validKart))
    return false;
  if (!Array.isArray(s.pickups) || s.pickups.length > 96) return false;
  for (const q of s.pickups) {
    if (!Array.isArray(q) || q.length !== 10 || !intIn(q[0], 0, MAX_GID) ||
        !numIn(q[1], -2000, 4000) || !numIn(q[2], -2000, 4000) ||
        !(q[3] === 0 || q[3] === 1) || !numIn(q[4], 0, 15) ||
        !(q[5] === 0 || q[5] === 1) || !numIn(q[6], 0, 31) ||
        !intIn(q[7], 0, 63) || !intIn(q[8], -1, 7) || !intIn(q[9], 0, 255))
      return false;
  }
  if (!Array.isArray(s.boxes) || s.boxes.length > 40) return false;
  for (const q of s.boxes) {
    if (!Array.isArray(q) || q.length !== 5 ||
        !numIn(q[0], -2000, 4000) || !numIn(q[1], -2000, 4000) ||
        !(q[2] === 0 || q[2] === 1) || !numIn(q[3], 0, 15) ||
        !intIn(q[4], 0, 63)) return false;
  }
  if (!Array.isArray(s.slicks) || s.slicks.length > 24) return false;
  for (const q of s.slicks) {
    if (!Array.isArray(q) || q.length !== 7 ||
        !numIn(q[0], -2000, 4000) || !numIn(q[1], -2000, 4000) ||
        !intIn(q[2], 0, 7) || !numIn(q[3], 0, 15) || !numIn(q[4], 0, 15) ||
        !(q[5] === 0 || q[5] === 1) || !intIn(q[6], 0, 63)) return false;
  }
  if (s.events !== undefined &&
      (!Array.isArray(s.events) || s.events.length > 24 ||
       !s.events.every(e => isObj(e) && typeof e.type === 'string' &&
         e.type.length <= 32))) return false;
  return true;
}

// Apply a host snapshot onto the guest's local race (created from the same
// start message). Position/velocity/angle blend by alpha (default 0.5:
// prediction stays smooth, error halves every 100 ms snapshot); a gap over
// 250px is a reset/teleport and snaps hard. Everything else is host truth
// copied verbatim. opts:
//   alpha: number 0..1, or function(hostIdx, localIdx) -> number
//          (e.g. gentler correction for the guest's own predicted kart)
//   swap01: host kart0<->local kart1, host kart1<->local kart0, so the
//          guest drives its local kart0 while the host sees it as kart1
//   mapKart: function(hostIdx) -> localIdx (overrides swap01)
//   events: false to keep local events instead of host's last-step events
//   force: apply even if trackIdx differs from the local race
// Returns true if applied, false if rejected (race untouched).
function applySnapshot(race, snap, opts) {
  opts = isObj(opts) ? opts : {};
  if (!isObj(race) || !Array.isArray(race.karts) || race.karts.length !== 8)
    return false;
  if (!validSnapshot(snap)) return false;
  if (!opts.force && Number.isFinite(race.trackIdx) &&
      race.trackIdx !== snap.trackIdx) return false;

  const mapKart = typeof opts.mapKart === 'function' ? opts.mapKart
    : opts.swap01 ? (i => i === 0 ? 1 : i === 1 ? 0 : i) : (i => i);
  // resolve mapping up front: a bad/duplicated mapping rejects whole
  const targets = [];
  for (let hi = 0; hi < 8; hi++) {
    const li = mapKart(hi);
    if (!intIn(li, 0, 7) || targets.includes(li) || !isObj(race.karts[li]))
      return false;
    targets.push(li);
  }

  for (let hi = 0; hi < 8; hi++) {
    const s = snap.karts[hi], k = race.karts[targets[hi]];
    let alpha = typeof opts.alpha === 'function'
      ? opts.alpha(hi, targets[hi]) : opts.alpha;
    alpha = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 0.5;
    const dist = Math.hypot(s.x - fin(k.x, s.x), s.y - fin(k.y, s.y));
    if (dist > 250 || !Number.isFinite(k.x) || !Number.isFinite(k.y)) alpha = 1;
    k.x = fin(k.x, s.x) + (s.x - fin(k.x, s.x)) * alpha;
    k.y = fin(k.y, s.y) + (s.y - fin(k.y, s.y)) * alpha;
    k.angle = Number.isFinite(k.angle) ? angLerp(k.angle, s.angle, alpha) : s.angle;
    k.vx = fin(k.vx, s.vx) + (s.vx - fin(k.vx, s.vx)) * alpha;
    k.vy = fin(k.vy, s.vy) + (s.vy - fin(k.vy, s.vy)) * alpha;
    k.speed = fin(k.speed, s.speed) + (s.speed - fin(k.speed, s.speed)) * alpha;
    // hard state: host truth, no blending (a blended cart is a wrong cart)
    k.wp = s.wp; k.lap = s.lap; k.progress = s.progress;
    k.finished = s.finished; k.finishTime = s.finishTime;
    k.cart = s.cart.slice(); k.kg = s.kg; k.got = new Set(s.got);
    k.item = s.item; k.boost = s.boost; k.chill = s.chill;
    k.shield = s.shield; k.spin = s.spin; k.drift = s.drift;
    k.driftTime = s.driftTime; k.driftCharge = s.driftCharge; k.off = s.off;
    k.aiLat = s.aiLat; k.aiErr = s.aiErr; k.listDoneAt = s.listDoneAt;
    k.warnedLap = s.warnedLap; k.contact = s.contact; k.stuck = s.stuck;
    k.reverseT = s.reverseT; k.bestProgress = s.bestProgress;
    k.lastProgressT = s.lastProgressT; k.wrongWay = s.wrongWay;
    k.wrongWarned = s.wrongWarned; k.resetCd = s.resetCd; k.dropCd = s.dropCd;
    k.contactCd = s.contactCd; k.boxCd = s.boxCd; k.grace = s.grace;
    k.boxRearm = s.boxRearm;
    k.boxRearmAt = s.boxRearmAt.map(q => ({ x: q[0], y: q[1] }));
    k.itemHeldT = s.itemHeldT; k.fullWarnAt = s.fullWarnAt;
    k.itemWarnAt = s.itemWarnAt; k.boxWarnAt = s.boxWarnAt;
    k.position = s.position;
    // idx/name/color/skill/isPlayer deliberately untouched (local identity)
  }

  race.pickups = snap.pickups.map(q => ({
    gid: q[0], x: q[1], y: q[2], taken: q[3], respawn: q[4],
    dropped: !!q[5], life: q[5] ? q[6] : undefined, seg: q[7],
    rearmKart: q[8], rearmMask: q[9],
  }));
  race.boxes = snap.boxes.map(q => ({
    x: q[0], y: q[1], taken: q[2], respawn: q[3], seg: q[4],
  }));
  race.slicks = snap.slicks.map(q => ({
    x: q[0], y: q[1], owner: q[2], life: q[3], age: q[4],
    ownerClear: !!q[5], seg: q[6],
  }));
  race.laps = snap.laps;
  race.list = snap.list.slice();
  race.time = snap.time;
  race._elapsed = snap.elapsed;
  race.countdown = snap.countdown;
  race.started = snap.started;
  // informational only: sim's RNG is a closure and cannot be rewound from
  // rngState; guest-side item rolls may differ between snapshots, then the
  // next snapshot's hard fields overwrite them. Host state is the truth.
  if (Number.isInteger(snap.rngState)) race.rngState = snap.rngState >>> 0;
  if (opts.events !== false && Array.isArray(snap.events))
    race.events = snap.events.map(encodeEvent).filter(Boolean);
  return true;
}

// ---------- generic message validation ----------
function isValidMsg(msg) {
  if (!isObj(msg) || msg.v !== VERSION || typeof msg.t !== 'string') return false;
  switch (msg.t) {
    case 'input': return decodeInput(msg) !== null;
    case 'start': return decodeStart(msg) !== null;
    case 'snap': return validSnapshot(msg);
    case 'hello': return msg.role === 'host' || msg.role === 'guest';
    case 'bye': return msg.reason === undefined ||
      (typeof msg.reason === 'string' && msg.reason.length <= 40);
    case 'ping': case 'pong': return Number.isFinite(msg.seq);
    default: return false;
  }
}

// ---------- PeerJS transport (browser only) ----------
// PeerJS free cloud handles signalling only; game traffic is direct
// WebRTC data channel between the two browsers. Needs internet for the
// CDN script + signalling; after that, NAT traversal is WebRTC's job
// (symmetric NAT on both ends can still fail — that surfaces as a
// connect timeout / error callback, single-player is unaffected).
let peerJsPromise = null;
function loadPeerJS() {
  if (typeof window === 'undefined' || typeof document === 'undefined')
    return Promise.reject(new Error('PeerJS transport needs a browser'));
  if (window.Peer) return Promise.resolve(window.Peer);
  if (peerJsPromise) return peerJsPromise;
  peerJsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      peerJsPromise = null;
      reject(new Error('PeerJS CDN load timed out (offline?)'));
    }, CONNECT_TIMEOUT_MS);
    script.src = PEERJS_CDN;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      if (window.Peer) resolve(window.Peer);
      else { peerJsPromise = null; reject(new Error('PeerJS loaded but window.Peer missing')); }
    };
    script.onerror = () => {
      clearTimeout(timer);
      peerJsPromise = null; // a later retry may succeed once back online
      reject(new Error('PeerJS CDN failed to load (offline?)'));
    };
    document.head.appendChild(script);
  });
  return peerJsPromise;
}

function netError(code, message) {
  const e = new Error(message || code);
  e.code = code; e.type = code;
  return e;
}

// Shared connection plumbing for host/guest. `role` decides which message
// types are expected; anything invalid or unexpected is dropped silently
// (a modified peer gets ignored, not obeyed).
function makeTransport(role, code, cb) {
  cb = isObj(cb) ? cb : {};
  const fire = (fn, arg) => { if (typeof fn === 'function') try { fn(arg); } catch (e) { /* UI callback must not kill transport */ } };
  const state = {
    peer: null, conn: null, closed: false, joined: false,
    lastSeen: 0, pingTimer: null, pingSeq: 0, outSeq: 0,
    connectTimer: null, leaveFired: false,
  };

  function sendRaw(msg) {
    if (state.closed || !state.conn || !state.conn.open) return false;
    try { state.conn.send(msg); return true; } catch (e) { return false; }
  }
  function stopTimers() {
    if (state.pingTimer) clearInterval(state.pingTimer);
    if (state.connectTimer) clearTimeout(state.connectTimer);
    state.pingTimer = state.connectTimer = null;
  }
  function fireLeave(reason) {
    if (state.leaveFired || state.closed) return;
    state.leaveFired = true;
    fire(cb.onLeave, reason);
  }
  function dropConn(reason, notify) {
    const conn = state.conn;
    state.conn = null; state.joined = false;
    if (state.pingTimer) clearInterval(state.pingTimer);
    state.pingTimer = null;
    if (conn) try { conn.close(); } catch (e) { /* already gone */ }
    if (notify) fireLeave(reason);
  }
  function startHeartbeat() {
    state.lastSeen = Date.now();
    if (state.pingTimer) clearInterval(state.pingTimer);
    state.pingTimer = setInterval(() => {
      if (state.closed || !state.conn) return;
      if (Date.now() - state.lastSeen > SILENCE_MS) {
        // abrupt drop (tab killed, network lost) often fires no close
        // event; silence is the signal. Host frees the slot for a rejoin,
        // guest falls back to local AI — both via onLeave.
        dropConn('timeout', true);
        if (role === 'guest') closePeer();
        return;
      }
      sendRaw(encodePing(++state.pingSeq));
    }, PING_MS);
  }
  function closePeer() {
    stopTimers();
    if (state.peer) try { state.peer.destroy(); } catch (e) { /* noop */ }
    state.peer = null;
  }

  function onData(msg) {
    if (!isValidMsg(msg)) return;
    state.lastSeen = Date.now();
    if (msg.t === 'ping') { sendRaw(encodePong(msg.seq)); return; }
    if (msg.t === 'pong' || msg.t === 'hello') return;
    if (msg.t === 'bye') { dropConn(msg.reason || 'bye', true); if (role === 'guest') closePeer(); return; }
    if (role === 'host' && msg.t === 'input') {
      const inp = decodeInput(msg);
      if (inp) fire(cb.onInput, inp);
    } else if (role === 'guest' && msg.t === 'snap') {
      fire(cb.onSnapshot, msg);
    } else if (role === 'guest' && msg.t === 'start') {
      const start = decodeStart(msg);
      if (start) fire(cb.onStart, start);
    }
    // wrong-direction messages (guest sending snapshots, host sending
    // inputs) fall through and are ignored: host authority is structural.
  }

  function wireConn(conn) {
    conn.on('data', onData);
    conn.on('close', () => {
      if (state.conn === conn) { dropConn('closed', true); if (role === 'guest') closePeer(); }
    });
    conn.on('error', err => fire(cb.onError,
      netError('connection-error', (err && err.message) || 'data channel error')));
  }
  function connOpened(conn) {
    if (state.connectTimer) clearTimeout(state.connectTimer);
    state.connectTimer = null;
    state.conn = conn; state.joined = true; state.leaveFired = false;
    sendRaw(encodeHello(role));
    startHeartbeat();
    if (role === 'host') fire(cb.onJoin, undefined);
  }

  function fail(code2, message) {
    if (state.closed) return;
    fire(cb.onError, netError(code2, message));
  }

  async function start() {
    const peerId = peerIdFor(code);
    if (!peerId) { fail('invalid-code', 'room code must be 6 readable characters'); return; }
    let Peer;
    try { Peer = await loadPeerJS(); }
    catch (e) { fail('peerjs-unavailable', e.message); return; }
    if (state.closed) return;

    state.connectTimer = setTimeout(() => {
      if (role === 'guest' && !state.joined) {
        fail('connect-timeout', 'could not reach host room ' + normalizeRoomCode(code) +
          ' (wrong code, host offline, or NAT blocked the connection)');
        closePeer();
      } else if (role === 'host' && !state.peerReady) {
        fail('connect-timeout', 'PeerJS signalling did not answer in 15s');
        closePeer();
      }
    }, CONNECT_TIMEOUT_MS);

    let peer;
    try {
      peer = role === 'host'
        ? new Peer(peerId, { debug: 0 })
        : new Peer({ debug: 0 }); // random id; only the host owns the room id
    } catch (e) { fail('peerjs-unavailable', e.message); return; }
    state.peer = peer;

    peer.on('open', () => {
      state.peerReady = true;
      if (role === 'host') {
        if (state.connectTimer) clearTimeout(state.connectTimer);
        state.connectTimer = null;
        fire(cb.onReady, normalizeRoomCode(code)); // room is joinable now
      } else {
        const conn = peer.connect(peerId, { reliable: true, serialization: 'json' });
        wireConn(conn);
        conn.on('open', () => connOpened(conn));
      }
    });
    peer.on('connection', conn => {
      if (role !== 'host') { try { conn.close(); } catch (e) { /* noop */ } return; }
      if (state.conn && state.conn.open) {
        // 2-player room: a third browser gets told, not silently queued
        conn.on('open', () => {
          try { conn.send(encodeBye('room-full')); } catch (e) { /* noop */ }
          setTimeout(() => { try { conn.close(); } catch (e) { /* noop */ } }, 100);
        });
        return;
      }
      wireConn(conn);
      conn.on('open', () => connOpened(conn));
    });
    peer.on('disconnected', () => {
      // signalling socket dropped; existing data channel may survive.
      // Try to re-register (host keeps its room id) and tell the UI.
      if (!state.closed && state.peer && !state.peer.destroyed) {
        fail('signalling-disconnected', 'PeerJS signalling disconnected, reconnecting');
        try { state.peer.reconnect(); } catch (e) { /* error event follows */ }
      }
    });
    peer.on('error', err => {
      const type = (err && err.type) || 'peer-error';
      if (type === 'unavailable-id')
        fail('room-taken', 'room code already in use, generate a new one');
      else if (type === 'peer-unavailable')
        fail('room-not-found', 'no host in room ' + normalizeRoomCode(code));
      else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed')
        fail('signalling-error', 'PeerJS cloud unreachable (' + type + ')');
      else if (type === 'browser-incompatible')
        fail('browser-incompatible', 'browser does not support WebRTC data channels');
      else
        fail(type, (err && err.message) || type);
      if ((type === 'unavailable-id' || type === 'peer-unavailable') && !state.joined)
        closePeer();
    });
  }

  const handle = {
    connected: () => !state.closed && state.joined && !!(state.conn && state.conn.open),
    close() {
      if (state.closed) return;
      sendRaw(encodeBye('closed'));
      state.closed = true;
      dropConn('closed', false);
      closePeer();
    },
    // host side; accepts a race object or a pre-encoded snapshot message
    sendSnapshot(raceOrSnap, seq) {
      const msg = isObj(raceOrSnap) && raceOrSnap.t === 'snap'
        ? raceOrSnap : encodeSnapshot(raceOrSnap, seq === undefined ? ++state.outSeq : seq);
      return sendRaw(msg);
    },
    // host side; accepts {trackIdx,seed,laps?,countdown?} or encoded start
    sendStart(start) {
      const msg = isObj(start) && start.t === 'start' ? start : encodeStart(start);
      return sendRaw(msg);
    },
    // guest side; accepts a raw input object or a pre-encoded input message
    sendInput(inp, seq) {
      const msg = isObj(inp) && inp.t === 'input'
        ? inp : encodeInput(inp, seq === undefined ? ++state.outSeq : seq);
      return sendRaw(msg);
    },
  };
  // start on a microtask so the caller holds the handle before any
  // callback (invalid code, cached PeerJS) can fire
  Promise.resolve().then(start);
  return handle;
}

// Host a room. Callbacks: onReady(code) room joinable, onJoin() guest in,
// onInput(decodedInput) ~20 Hz, onLeave(reason), onError(err with .code).
// Returns {sendSnapshot, sendStart, close, connected} immediately.
function hostRoom(code, cb) {
  const h = makeTransport('host', code, cb);
  return { sendSnapshot: h.sendSnapshot, sendStart: h.sendStart,
    close: h.close, connected: h.connected };
}
// Join a room by code. Callbacks: onStart({trackIdx,seed,...}),
// onSnapshot(snapMsg) ~10 Hz (feed to applySnapshot), onLeave(reason),
// onError(err with .code). Returns {sendInput, close, connected}.
function joinRoom(code, cb) {
  const h = makeTransport('guest', code, cb);
  return { sendInput: h.sendInput, close: h.close, connected: h.connected };
}

const API = {
  VERSION, PEERJS_CDN, CONNECT_TIMEOUT_MS,
  genRoomCode, validRoomCode, normalizeRoomCode, peerIdFor,
  encodeInput, decodeInput, encodeSnapshot, applySnapshot,
  encodeStart, decodeStart, encodeHello, encodeBye, encodePing, encodePong,
  isValidMsg, loadPeerJS, hostRoom, joinRoom,
};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
root.NET = API;
})(typeof window !== 'undefined' ? window : globalThis);
