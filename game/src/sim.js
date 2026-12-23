// SUPERMARKET GRAND PRIX — pure simulation (browser + node, no assets, no network)
// Mechanism: every grocery you grab makes your cart faster but harder to steer.
// Cross the checkout finish with your shopping list complete, or the lap does not count.
(function (root) {
'use strict';

// ---------- deterministic RNG (seed 0 is a real seed, not seed 1) ----------
function rng(seed) { let s = seed >>> 0; const f = // LCG state 0 is legal: the || fallback made seed 0 identical to seed 0x9e3779b9
    function () { s = (s * 1664525 + 1013904223) >>> 0; f.state = s; return s / 4294967296; }; f.state = s; return f; } // state is serializable
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const TAU = Math.PI * 2;
function angDiff(a, b) { if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  let d = (a - b) % TAU; if (!Number.isFinite(d)) return 0; // 1e308 - -1e308 overflowed to NaN
  if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }

// ---------- groceries: weight is the whole game ----------
const GROCERIES = [
  ['Milk 2L', 2.0, '#f4f6f8', '🥛'], ['Watermelon', 5.5, '#2e9e4f', '🍉'], ['Rice sack', 5.0, '#e8dcc0', '🍚'],
  ['Egg crate', 1.2, '#f7e3b0', '🥚'], ['Cheese wheel', 3.4, '#f6c945', '🧀'], ['Soda 6-pack', 3.6, '#d64541', '🥤'],
  ['Baguette', 0.4, '#d9a45b', '🥖'], ['Pumpkin', 4.2, '#e67e22', '🎃'], ['Honey jar', 0.8, '#f0a500', '🍯'],
  ['Coffee beans', 1.0, '#6f4e37', '☕'], ['Olive oil', 1.6, '#7a9a3d', '🫒'], ['Birthday cake', 2.4, '#f6a5c0', '🎂'],
  ['Frozen turkey', 6.0, '#c98a6b', '🦃'], ['Cereal box', 0.6, '#4a90d9', '🥣'], ['Jam jars', 1.4, '#b03060', '🍓'],
  ['Potato sack', 4.8, '#b08954', '🥔'], ['Ice-cream tub', 1.8, '#a5d8f0', '🍨'], ['Pineapple', 1.5, '#e8c832', '🍍'],
  ['Flour bag', 3.0, '#efe9dc', '🌾'], ['Ketchup crate', 2.8, '#c0392b', '🍅'], ['Noodle brick', 0.5, '#e8b04b', '🍜'],
  ['Chocolate slab', 0.9, '#5b3a29', '🍫'], ['Yogurt tray', 1.1, '#f2c4d8', '🍦'], ['Dumbbell', 7.0, '#555f6e', '🏋️'],
].map((g, i) => ({ id: i, name: g[0], kg: g[1], color: g[2], icon: g[3] }));

// weight tradeoff: heavier = higher top speed + momentum, worse steering + accel
const CART_CAP_KG = 34;
function weightEffects(kg) {
  const num = Number(kg); const w = Math.min(Math.max(Number.isNaN(num) ? 0 : num, 0), CART_CAP_KG); // Infinity is a full cart, not an empty one (667)
  return {
    topSpeed: 300 + Math.min(w,20) * 7.5 + Math.max(0,w-20) * 3.75, // diminishing past 20kg (693): wide aisles made dumbbell-hoarding free speed; 300 empty -> 502.5 full
    accel: 340 - w * 5.2,                             // px/s^2: 340 -> 163
    steer: 2.9 - w * 0.045,                           // rad/s : 2.90 -> 1.37
    grip: 7.5 - w * 0.13,                             // lateral grip: driftier when heavy
    brake: 520 - w * 6,
  };
}
// item odds by position: leaders get defence, trailers get catch-up tools
function pickItem(position, roll) {
  position = Number.isFinite(position) ? clamp(Math.floor(position), 1, 8) : 4;
  roll = Number.isFinite(roll) ? clamp(roll, 0, 0.999999) : 0.5;
  const table = position <= 2 ? [['shield', .42], ['peel', .38], ['coupon', .14], ['freezer', .06]]
    : position >= 6 ? [['coupon', .44], ['freezer', .30], ['shield', .16], ['peel', .10]]
    : [['coupon', .30], ['peel', .25], ['freezer', .22], ['shield', .23]];
  let acc = 0;
  for (const [id, w] of table) { acc += w; if (roll < acc) return id; }
  return table[table.length - 1][0];
}

// ---------- power items (original names) ----------
const POWER_ITEMS = [
  { id: 'coupon', name: '2-FOR-1 BOOST', icon: '🎟️', desc: 'Coupon boost: +55% speed for 2.2s' },
  { id: 'peel', name: 'SPILL SLICK', icon: '🍌', desc: 'Drop a spill slick behind you' },
  { id: 'freezer', name: 'FREEZER BLAST', icon: '❄️', desc: 'Rivals ahead are chilled slow for 1.6s' },
  { id: 'shield', name: 'PRICE-CHECK SHIELD', icon: '🛡️', desc: 'Blocks one slick or blast' },
];

// ---------- racers ----------
const RACERS = [
  { name: 'YOU', color: '#e63946', skill: 1.0, blurb: 'List in hand. No mercy.' },
  { name: 'GRANNY GERT', color: '#9b5de5', skill: 0.97, loadCap: [13, 20], blurb: 'Has couponed since 1962.' },
  { name: 'DAD MODE DAN', color: '#4361ee', skill: 0.95, loadCap: [11, 19], blurb: 'Says he does not need a list.' },
  { name: 'AISLE ACE ANA', color: '#06d6a0', skill: 0.99, loadCap: [10, 20], blurb: 'Knows every shortcut shelf.' },
  { name: 'BULK BUYER BO', color: '#f77f00', skill: 0.94, loadCap: [18, 23], blurb: 'Buys 40 of everything.' }, // 975: 96-race audit BO bottom-2; skill 0.94 paired -0.50 places, cap keeps bulk identity
  { name: 'SPEEDY SUE', color: '#ef476f', skill: 0.98, loadCap: [10, 20], blurb: 'In and out in four minutes.' },
  { name: 'CART WHISPERER', color: '#118ab2', skill: 0.955, loadCap: [16, 19], blurb: 'One wobbly wheel, zero fear.' }, // 1046: 192-race audit fixed bottom (6.3% wins, cup 136 vs field 142-160); skill multiplies desired+top speed, BO 0.94 is bulk-compensated, WHISPERER was not
  { name: 'MANAGER MAX', color: '#ffd166', skill: 0.96, loadCap: [15, 19], blurb: 'Clean-up on every aisle.' },
];

// 996: ANA/SUE skill+lightest cap stacked (37.5% of wins), WHISPERER/MAX reverse: capDone ANA/SUE 18->20, WHISPERER/MAX 22/21->19
// 943: load caps per character (BO buys everything = heaviest, ANA/SUE
// light): idx%4 made the strongest AI also the heaviest, compounding.
function loadCaps(k) { const r = RACERS[k.idx]; return (r && r.loadCap) || [10, 18]; }
// 940/941: one grocery radius + AI cap rule everywhere (claim, main,
// post-collision): player decoys need a deliberate 32px line; AI cap
// counts the item being loaded, not just current weight.
function groceryRadius(race, k, gid, input) {
  const human = input && ((k.isPlayer && !input.autopilot) ||
    (input.humans && typeof input.humans[k.idx] === 'object' && input.humans[k.idx]));
  return human && !(race.list.includes(gid) && !k.got.has(gid)) ? 32 : 46; // 1066 online: remote human decoys also need a deliberate line
}
function aiRefusesGrocery(race, k, gid) {
  const missNow = missing(race, k).length;
  const duplicate = race.list.includes(gid) && k.got.has(gid);
  const [capMiss, capDone] = loadCaps(k);
  const after = k.kg + GROCERIES[gid].kg;
  if (missNow && after > capMiss + 1.5 && (!race.list.includes(gid) || duplicate)) return true;
  if (!missNow && after > capDone + 1.5) return true;
  return false;
}

// ---------- 12 hand-made aisle tracks (waypoint loops, world px) ----------
function loop(pts) { return pts.map(p => ({ x: p[0], y: p[1] })); }
const TRACKS = [
  { name: 'AISLE 1 · DAIRY DASH', theme: '#bfe3f2', floor: '#dfe9ee', laps: 3, width: 190,
    pts: loop([[300,850],[300,350],[650,220],[1100,220],[1450,350],[1450,850],[1100,980],[650,980]]) },
  { name: 'AISLE 2 · PRODUCE LOOP', theme: '#cdeac0', floor: '#e6efdc', laps: 3, width: 185,
    pts: loop([[350,900],[250,500],[500,260],[900,380],[1250,240],[1500,520],[1350,900],[900,780],[600,980]]) },
  { name: 'AISLE 3 · BAKERY BENDS', theme: '#f6dfba', floor: '#f3ead9', laps: 3, width: 180,
    pts: loop([[300,600],[450,300],[800,300],[950,560],[1300,300],[1500,600],[1300,920],[900,720],[550,920]]) },
  { name: 'AISLE 4 · FROZEN FREEWAY', theme: '#c3d9f5', floor: '#e2ebf7', laps: 3, width: 200,
    pts: loop([[250,300],[800,200],[1500,300],[1500,900],[800,1000],[250,900]]) },
  { name: 'AISLE 5 · SNACK SERPENT', theme: '#f9cfc0', floor: '#f6e7df', laps: 3, width: 175,
    pts: loop([[300,900],[300,300],[600,300],[600,650],[950,650],[950,300],[1400,300],[1400,900],[950,900],[600,900]]) },
  { name: 'AISLE 6 · MEAT MARKET GP', theme: '#f3c6c6', floor: '#f0e2e2', laps: 3, width: 185,
    pts: loop([[400,950],[250,450],[650,250],[900,520],[1200,250],[1520,500],[1350,950],[900,800]]) },
  { name: 'AISLE 7 · CEREAL CIRCUIT', theme: '#fde9a8', floor: '#f7efd2', laps: 3, width: 190,
    pts: loop([[300,850],[350,300],[750,450],[1050,250],[1450,400],[1400,900],[1000,750],[650,970]]) },
  { name: 'AISLE 8 · DRINKS DERBY', theme: '#bde0e8', floor: '#e0ecec', laps: 3, width: 180,
    pts: loop([[500,950],[280,600],[520,280],[880,480],[1150,260],[1480,560],[1250,950],[880,760]]) },
  { name: 'AISLE 9 · BULK BUY RING', theme: '#d9d2e9', floor: '#e9e6f2', laps: 3, width: 210,
    pts: loop([[350,600],[600,250],[1150,250],[1450,600],[1150,950],[600,950]]) },
  { name: 'AISLE 10 · DELI TWIST', theme: '#f5d7b0', floor: '#f2e8d8', laps: 3, width: 175,
    pts: loop([[300,950],[300,350],[700,350],[700,700],[1050,700],[1050,350],[1450,350],[1450,950],[1050,950],[700,950]]) },
  { name: 'AISLE 11 · GARDEN CENTRE', theme: '#c8ecc8', floor: '#e4f0e0', laps: 3, width: 185,
    pts: loop([[350,900],[250,400],[600,220],[880,500],[1180,220],[1500,450],[1400,920],[950,780],[620,980]]) },
  { name: 'AISLE 12 · CHECKOUT FINALE', theme: '#ffd6d6', floor: '#f4e3e3', laps: 3, width: 195,
    pts: loop([[300,600],[500,260],[900,260],[1100,540],[1400,300],[1520,700],[1200,960],[700,800],[420,960]]) },
];

const ACHIEVEMENTS = [
  'First checkout', 'List complete', 'Heavy hauler (20kg+)', 'Featherweight win (list-only cart)', 'Drift king (2s drift in a race)', // 1047 names match actual checks (was: total/finish/full/contact hid thresholds) // thresholds reachable in a real race (636): <10kg/5s measured 0/96 // 807: <16kg still impossible in 40.5% (list >=16kg); list-only is always attainable // 798 history
  'Coupon collector (10 boosts)', 'Slick trick', 'Freezer burn', 'Shield save', 'Photo finish (<0.5s)',
  'Comeback (P7 to first)', 'Clean race (no spin)', 'Championship points', 'Championship winner', 'All 12 aisles raced',
  'Watermelon express', 'Turkey trouble', 'Egg-cellent (carry eggs aboard)', 'Last lap hero', 'Grid to glory (lead lap 1, win)',
  'Offtrack explorer (3s off-aisle)', 'Cart-to-cart contact (3 hard hits)', 'Speed 500 club', 'Full cart (30kg+)',
].map((n, i) => ({ id: i, name: n }));
// shared mutable constants: one race mutating race.track poisoned every
// later race and sanitize recovery reassigned the same broken object (679)
for (const arr of [GROCERIES, POWER_ITEMS, RACERS, TRACKS, ACHIEVEMENTS]) {
  for (const o of arr) { if (o && Array.isArray(o.pts)) { o.pts.forEach(pt => Object.freeze(pt)); Object.freeze(o.pts); } Object.freeze(o); }
  Object.freeze(arr);
}

// ---------- geometry ----------
function segDist(px, py, a, b) {
  if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y) ||
      !Number.isFinite(b.x) || !Number.isFinite(b.y) ||
      !Number.isFinite(px) || !Number.isFinite(py)) return { d: 1e9, x: 0, y: 0, t: 0 };
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
  let t = ((px - a.x) * dx + (py - a.y) * dy) / L2; t = clamp(t, 0, 1);
  const x = a.x + dx * t, y = a.y + dy * t;
  return { d: Math.hypot(px - x, py - y), x, y, t };
}
function trackDist(track, x, y) {
  if (!track || !Array.isArray(track.pts) || !track.pts.length)
    return { d: 1e9, x: 0, y: 0, seg: 0, t: 0 }; // empty geometry must not crash the camera/walls
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    const p0 = track.pts[0]; // corrupt first point must not throw either
    return { d: 1e9, x: p0 && Number.isFinite(p0.x) ? p0.x : 0,
      y: p0 && Number.isFinite(p0.y) ? p0.y : 0, seg: 0, t: 0 }; } // NaN must not poison walls/camera, not even via a NaN first point
  let best = { d: 1e9, x, y, seg: 0, t: 0 };
  for (let i = 0; i < track.pts.length; i++) {
    const r = segDist(x, y, track.pts[i], track.pts[(i + 1) % track.pts.length]);
    if (r.d < best.d) best = { d: r.d, x: r.x, y: r.y, seg: i, t: r.t };
  }
  return best;
}
function pointAt(track, segFloat, lateral) {
  if (!track || !Array.isArray(track.pts) || !track.pts.length)
    return { x: 0, y: 0, ang: 0 }; // empty geometry: a safe origin, never a crash
  segFloat = Number.isFinite(segFloat) ? segFloat : 0;
  lateral = Number.isFinite(lateral) ? clamp(lateral, -1000, 1000) : 0; // a 1e308 lateral returned a 1e308 world point: camera/walls must stay finite
  const n = track.pts.length, i = ((Math.floor(segFloat) % n) + n) % n, f = segFloat - Math.floor(segFloat);
  const a = track.pts[i], b = track.pts[(i + 1) % n];
  if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y) ||
      !Number.isFinite(b.x) || !Number.isFinite(b.y)) return { x: 0, y: 0, ang: 0 }; // corrupt points: safe origin like trackDist, never throw
  const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  return { x: x + Math.cos(ang + Math.PI / 2) * (lateral || 0), y: y + Math.sin(ang + Math.PI / 2) * (lateral || 0), ang };
}

// ---------- race creation ----------
const LIST_SIZE = 6;
function createRace(trackIdx, seed, opts) {
  opts = opts || {};
  // sanitize caller input: a bad index/lap count must never crash or
  // produce an unwinnable race (negative % in JS stays negative)
  trackIdx = Number.isFinite(trackIdx) ? Math.floor(trackIdx) : 0;
  trackIdx = ((trackIdx % TRACKS.length) + TRACKS.length) % TRACKS.length;
  const track = TRACKS[trackIdx];
  const rand = rng(Number.isFinite(seed) ? seed : 12345);
  const laps = Number.isFinite(opts.laps) ? clamp(Math.floor(opts.laps), 1, 9) : track.laps;
  // shopping list: 6 distinct groceries, shared by everyone (fair + readable)
  // list total weight is bounded (621): pure-random lists ran 4.7-28.9kg,
  // so round difficulty and the featherweight achievement were a lottery
  let list = [];
  for (let attempt = 0; attempt < 24; attempt++) {
    const pool = GROCERIES.map(g => g.id); list = [];
    while (list.length < LIST_SIZE) { const id = pool.splice(Math.floor(rand() * pool.length), 1)[0]; list.push(id); }
    const totalKg = list.reduce((a, id) => a + GROCERIES[id].kg, 0);
    if (totalKg >= 9 && totalKg <= 21) break;
  }
  // grocery pickups: list items respawn around the loop + decoy heavy/light items
  const pickups = [];
  const nSeg = track.pts.length;
  // Guarantee every list item spawns repeatedly AND spread around the
  // loop. A plain shuffle clustered both copies of an item in adjacent
  // slots on 16% of seeds (max gap 96% of the lap: miss the cluster and
  // the next copy is almost a full lap away). Stratified assignment:
  // each item's copies get evenly spaced target phases (random rotation
  // per item), then claim the nearest free list slot.
  const listSeq = [];
  {
    // Balanced spawn patterns (one per checkpoint count, searched
    // offline): every item's copies are spread so the largest gap
    // between copies is <=50% of the lap on every track. A plain
    // shuffle clustered both copies adjacently on 16% of seeds (gap
    // 96% of the lap), and simply repeating the list left the 2-copy
    // items on 8-checkpoint tracks with a 62.5% gap. Random rotation
    // + the random list order keep the pattern from being memorised.
    const PATTERNS = { 6: '012345012345', 8: '0132405132014352',
      9: '012345012345012345', 10: '13504123051420315402' };
    const pat = PATTERNS[nSeg] || '012345012345012345012345', offset = Math.floor(rand() * pat.length); // unknown checkpoint count must not crash race creation
    // permute digit->item (622): pattern digits occur unequally (8-seg
    // positions 4-5 had ~30% fewer copies), and rotation alone pinned
    // the scarcity to the last two list slots every race
    const perm = [0, 1, 2, 3, 4, 5];
    for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    for (let s = 0; s < pat.length; s++)
      listSeq.push(list[perm[+pat[(s + offset) % pat.length]]]);
  }
  let listPtr = 0;
  for (let i = 0; i < nSeg * 3; i++) {
    const isList = i % 3 !== 2;
    const segF = (i / 3) + rand() * (isList ? 0.11 : 0.22); // list jitter halved: full jitter pushed copy gaps past half a lap
    const lat = (rand() - 0.5) * (track.width - 70);
    const gid = isList ? listSeq[listPtr++] : Math.floor(rand() * GROCERIES.length);
    const p = pointAt(track, segF, lat);
    pickups.push({ x: p.x, y: p.y, gid, taken: 0, respawn: 0, seg: Math.floor(segF) % nSeg });
  }
  // item boxes
  const boxes = [];
  for (let i = 0; i < nSeg; i++) {
    const lats = nSeg >= 9 && i < nSeg - 1 ? [(i % 2 ? 1 : -1) * track.width / 5] : [-track.width / 5, track.width / 5]; // 1020: final leg keeps both (grid relocation moves one past checkout, 587); 10-seg tracks ran 45+ item uses/race (938 spam line was 40); one alternating box/seg normalizes encounter rate
    for (const lat of lats) { // 897: width/4 put boxes 45-52px off centre, beyond 44px pickup radius: centreline driving found no item system
      const p = pointAt(track, i + 0.5, lat);
      boxes.push({ x: p.x, y: p.y, taken: 0, respawn: 0, seg: i }); // seg tag: no collecting through shelves
    }
  }
  // AI grid slots rotate by seed (623): fixed slots + fixed skill made
  // the front pair win 47% and the back pair 3% over 96 races, so the
  // championship was decided by the grid, not the driving. Player P5.
  const aiSlots = [0, 1, 2, 3, 5, 6, 7], rot = Math.floor(rand() * 7);
  const gridSlot = [4, ...aiSlots.map((_, i) => aiSlots[(i + rot) % 7])];
  const karts = RACERS.map((r, i) => {
    const slot = gridSlot[i], row = Math.floor(slot / 2), col = slot % 2;
    const lastSeg = Math.hypot(track.pts[0].x - track.pts[track.pts.length - 1].x,
                               track.pts[0].y - track.pts[track.pts.length - 1].y);
    // grid must fit inside the final leg: on short last segments the back
    // rows staged a whole leg early (progress < -1, checkpoint skipped,
    // positions scrambled by the projection formula at GO)
    // rowGap >= collision diameter: same-column rows must not overlap
    const rowGap = Math.min(92, Math.max(60, (lastSeg - 150) / 3)); // 802: front pair won 50% of 36, back pair 3%: 405px grid spread was the biggest single-race variable; player fixed P5
    const back = (60 + row * rowGap) / lastSeg;
    const p = pointAt(track, -back, col === 0 ? -44 : 44);
    return {
      idx: i, name: r.name, color: r.color, skill: r.skill, isPlayer: i === 0,
      x: p.x, y: p.y, angle: p.ang, vx: 0, vy: 0, speed: 0,
      wp: 0, lap: 1, progress: -back, finished: false, finishTime: 0,
      cart: [], kg: 0, got: new Set(), item: null, boost: 0, chill: 0, shield: 0, spin: 0,
      drift: 0, driftTime: 0, driftCharge: 0, off: false, aiLat: (rand() - 0.5) * 90, aiErr: rand() * TAU,
      listDoneAt: 0, warnedLap: 0, contact: 0, stuck: 0, reverseT: 0, bestProgress: -99, lastProgressT: 0,
      wrongWay: false, wrongWarned: false, resetCd: 0, dropCd: 0, contactCd: 0, boxCd: 0, grace: 0, boxRearm: false, boxRearmAt: [], itemWarnAt: -99, boxWarnAt: -99,
    };
  });
  // grid spawns must not hand out free items/groceries at GO (mid-grid
  // karts started inside a box radius on 9/12 tracks and could freezer
  // the field in step 2): relocate spawns near a grid slot forward along
  // their leg instead of deleting them, so list copies stay available on
  // lap 1 and nobody collects without driving to it
  [...pickups, ...boxes].forEach((q, qi) => { // varied hop: a fixed shift stacked every grid spawn into one cluster
    for (let hop = 0; hop < 40 && karts.some(k => Math.hypot(k.x - q.x, k.y - q.y) < 95); hop++) { // 4 hops ran out hopping row to row on Frozen Freeway: a list grocery stayed 27px from a grid slot and was collected free at GO (585)
      // advance along the loop by segment fraction, wrapping the corner:
      // hopping in a straight line past pts[0] then clamping toward the
      // nearest centreline stacked relocated spawns on one corner point
      // (125 exact stacks per 1200 races, list copies wasted on top of
      // each other). Lateral offset is preserved, so spawns stay spread.
      const a = track.pts[q.seg % nSeg], b = track.pts[(q.seg + 1) % nSeg];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const t = ((q.x - a.x) * dx + (q.y - a.y) * dy) / (len * len);
      const lat = (q.x - a.x) * (-dy / len) + (q.y - a.y) * (dx / len);
      const maxLat = track.width / 2 - 30;
      const segF = q.seg + t + (165 + (qi * 53) % 170 + hop * 61) / len; // escalating hop: fixed hops landed in the next grid row and burned the budget (585)
      const np = pointAt(track, segF, clamp(lat, -maxLat, maxLat));
      q.x = np.x; q.y = np.y;
      q.seg = ((Math.floor(segF) % nSeg) + nSeg) % nSeg;
    }
  });
  // spawn separation: adjacent slots (and relocated grid spawns landing
  // on a box) could stack two spawns on one point, wasting a list copy
  // and reading as one grocery. Advance the later spawn along the loop
  // until it clears its neighbour and the grid.
  {
    const allSpawns = [...pickups, ...boxes], maxLat = track.width / 2 - 30;
    const advanceSpawn = q => {
      const a = track.pts[q.seg % nSeg], b = track.pts[(q.seg + 1) % nSeg];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const t = ((q.x - a.x) * dx + (q.y - a.y) * dy) / (len * len);
      const lat = (q.x - a.x) * (-dy / len) + (q.y - a.y) * (dx / len);
      const segF = q.seg + t + 42 / len;
      const np = pointAt(track, segF, clamp(lat, -maxLat, maxLat));
      q.x = np.x; q.y = np.y;
      q.seg = ((Math.floor(segF) % nSeg) + nSeg) % nSeg;
    };
    for (let pass = 0; pass < 16; pass++) { // 3 passes left pairs 6px apart: moving b created new conflicts with earlier spawns that were never rechecked (586)
      let moved = false;
      for (let i = 0; i < allSpawns.length; i++)
        for (let j = i + 1; j < allSpawns.length; j++) {
          const a = allSpawns[i], b = allSpawns[j];
          for (let tries = 0; tries < 8 &&
               Math.hypot(a.x - b.x, a.y - b.y) < 34; tries++) {
            advanceSpawn(b); moved = true;
            for (let g = 0; g < 14 &&
                 karts.some(k => Math.hypot(k.x - b.x, k.y - b.y) < 95); g++)
              advanceSpawn(b); // separation must not push a spawn back onto the grid: grid rows span ~400px, four hops still landed inside collect radius
          }
        }
      if (!moved) break;
    }
  }
  // Grid relocation shoved every final-leg spawn past the checkout into
  // segment 0: list copies clustered there and the largest copy gap hit
  // 80% of the lap (design promise: <=50%), and the final straight had
  // zero item boxes in 2400/2400 sampled races. Repair both after
  // relocation/separation: move a clustered copy into the largest gap,
  // and return a box to any segment left with none. Placements must
  // still clear the grid (>=95px) and other spawns (>=34px). (587)
  const repairSpawns = () => { // run again after the grid sweep: sweep moves broke the <=55% copy gap (680)
    const segFOf = q => { const a = track.pts[q.seg % nSeg], b = track.pts[(q.seg + 1) % nSeg];
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
      return q.seg + clamp(((q.x - a.x) * dx + (q.y - a.y) * dy) / L2, 0, 1); };
    const allSpawns = [...pickups, ...boxes];
    const placeOk = (q, x, y, minSep) => karts.every(k => Math.hypot(k.x - x, k.y - y) >= 95) &&
      allSpawns.every(o => o === q || Math.hypot(o.x - x, o.y - y) >= minSep);
    const tryPlace = (q, segF, minSep = 34) => {
      for (const dSeg of [0, 0.06, -0.06, 0.12, -0.12, 0.2, -0.2, 0.3, -0.3, 0.4, -0.4, 0.48, -0.48, 0.5, -0.5])
        for (const lat of [75, -75, 60, -60, 45, -45, 30, -30, 0]) { // grid spans most of the final leg: only a far-lateral slot clears every kart by 95px (587)
          const np = pointAt(track, segF + dSeg, clamp(lat, -(track.width / 2 - 30), track.width / 2 - 30));
          if (placeOk(q, np.x, np.y, minSep)) { q.x = np.x; q.y = np.y;
            q.seg = ((Math.floor(segF + dSeg) % nSeg) + nSeg) % nSeg; return true; }
        }
      return false;
    };
    for (let iter = 0; iter < 36; iter++) {
      let moved = false;
      for (const id of list) {
        const copies = pickups.filter(q => q.gid === id)
          .map(q => ({ q, f: segFOf(q) })).sort((a, b) => a.f - b.f);
        if (copies.length < 2) continue;
        const gapsOf = fs => fs.map((f, i) => { const nx = fs[(i + 1) % fs.length];
          return { start: f, gap: ((nx - f) % nSeg + nSeg) % nSeg || nSeg }; });
        const maxGap = Math.max(...gapsOf(copies.map(c => c.f)).map(g => g.gap));
        if (maxGap <= nSeg * 0.55) continue;
        // Choose the donor by the gap AFTER removal: moving an endpoint
        // of the largest gap to its midpoint just oscillates (2 copies
        // at 0.77/3.37 on 8 segments bounced forever at 67% gap). The
        // right donor leaves a remaining gap whose midpoint placement
        // minimises the resulting maximum. (587)
        const donors = copies.map(c => {
          const rest = copies.filter(o => o !== c).map(o => o.f);
          const gs = gapsOf(rest).sort((a, b) => b.gap - a.gap);
          const score = Math.max(gs[0].gap / 2, gs[1] ? gs[1].gap : 0);
          return { q: c.q, score, target: gs[0].start + gs[0].gap / 2 };
        }).filter(d => d.score < maxGap - 1e-9).sort((a, b) => a.score - b.score);
        for (const d of donors)
          if (tryPlace(d.q, d.target) || tryPlace(d.q, d.target, 22)) { moved = true; break; }
      }
      if (!moved) break;
    }
    for (let seg = 0; seg < nSeg; seg++) {
      if (boxes.some(b => b.seg === seg)) continue; // final straight must offer a power-up before checkout too
      const counts = boxes.reduce((m, b) => (m[b.seg] = (m[b.seg] || 0) + 1, m), {});
      const donor = boxes.filter(b => counts[b.seg] >= 2) // 1020: fewer boxes on long tracks, no seg reaches 3 donors
        .sort((a, b) => counts[b.seg] - counts[a.seg])[0];
      if (donor) { // grid rows span the final leg, so no slot clears
        // every kart by 95px on most tracks: search the whole segment
        // for the slot farthest from the grid (still >=70px, well
        // outside the 44px collect radius: no free box at GO) (587)
        let best = null;
        for (let f = seg; f <= seg + 1; f += 0.02)
          for (const lat of [75, -75, 55, -55, 35, -35, 0]) {
            const np = pointAt(track, f, clamp(lat, -(track.width / 2 - 30), track.width / 2 - 30));
            const gd = Math.min(...karts.map(k => Math.hypot(k.x - np.x, k.y - np.y)));
            const sd = Math.min(...allSpawns.filter(o => o !== donor)
              .map(o => Math.hypot(o.x - np.x, o.y - np.y)));
            if (gd >= 70 && sd >= 22 && (!best || gd > best.gd))
              best = { x: np.x, y: np.y, seg: Math.floor(f) % nSeg, gd };
          }
        if (best) { donor.x = best.x; donor.y = best.y; donor.seg = best.seg; }
      }
    }
    // Same relocation emptied the final leg of groceries in 86% of
    // races (boxes were repaired in 587, groceries were not): the last
    // list item could then only be grabbed past the line, forcing an
    // extra lap, and pre-collect almost never had anything to collect.
    // Return one list copy to the final leg, donor chosen so its own
    // copy gap stays <=55% of the lap. (603)
    if (!pickups.some(q => q.seg === nSeg - 1 && list.includes(q.gid))) {
      const gapAfter = (donor, targetF) => {
        const fs = pickups.filter(q => q.gid === donor.gid)
          .map(q => q === donor ? targetF : segFOf(q)).sort((a, b) => a - b);
        let mg = 0;
        fs.forEach((f, i) => { const nx = fs[(i + 1) % fs.length];
          mg = Math.max(mg, ((nx - f) % nSeg + nSeg) % nSeg || nSeg); });
        return mg;
      };
      let best = null;
      for (let f = nSeg - 1; f <= nSeg - 0.06; f += 0.02) // before the checkout plane: past it, the past-line guard makes it uncollectable on the final lap
        for (const lat of [75, -75, 55, -55, 35, -35, 0]) {
          const np = pointAt(track, f, clamp(lat, -(track.width / 2 - 30), track.width / 2 - 30));
          const gd = Math.min(...karts.map(k => Math.hypot(k.x - np.x, k.y - np.y)));
          if (gd < 50) continue; // outside the 46px collect radius: no free list item at GO (70 was unreachable on the two short final legs, grid spans them)
          const sd = Math.min(...allSpawns.map(o => Math.hypot(o.x - np.x, o.y - np.y)));
          if (sd < 22) continue;
          const score = gd + Math.min(sd, 60);
          if (!best || score > best.score) best = { x: np.x, y: np.y, f, score, sd };
        }
      if (best) {
        const donors = pickups.filter(q => list.includes(q.gid) && q.seg !== nSeg - 1)
          .map(q => ({ q, gap: gapAfter(q, best.f),
            segCount: pickups.filter(o => o.seg === q.seg).length }))
          .sort((a, b) => (a.gap <= nSeg * 0.55 ? 0 : 1) - (b.gap <= nSeg * 0.55 ? 0 : 1) ||
            b.segCount - a.segCount || a.gap - b.gap);
        const donor = donors[0] && donors[0].q;
        if (donor) { donor.x = best.x; donor.y = best.y; donor.seg = nSeg - 1; }
      }
    }
  };
  repairSpawns();
  // final grid-clearance sweep (637): repairs above could still leave a
  // spawn inside collect radius (Frozen Freeway seed 2106457: list item
  // 29px from a grid slot, collected free at GO). Push any such spawn
  // forward along the loop until it clears every kart by 55px.
  const gridSweep = () => { for (const q of [...pickups, ...boxes]) {
    if (!karts.some(k => Math.hypot(k.x - q.x, k.y - q.y) < 55)) continue;
    const a = track.pts[q.seg % nSeg], b = track.pts[(q.seg + 1) % nSeg];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const t0 = ((q.x - a.x) * dx + (q.y - a.y) * dy) / (len * len);
    const lat0 = (q.x - a.x) * (-dy / len) + (q.y - a.y) * (dx / len);
    const finalList = q.seg === nSeg - 1 && list.includes(q.gid);
    let placed = false;
    // search, never blind-hop: hopping forward pushed the final-leg list
    // copy past checkout (603 broken) and stacked spawns on each other
    for (const dPx of [70, -70, 140, -140, 210, -210, 300, -300, 420, -420, 0])
      for (const lat of [lat0, 75, -75, 60, -60, 35, -35, 0]) {
        const segF = q.seg + t0 + dPx / len;
        if (finalList && (segF < nSeg - 1 || segF > nSeg - 0.02)) continue;
        const np = pointAt(track, segF, clamp(lat, -(track.width / 2 - 30), track.width / 2 - 30));
        if (!karts.every(k => Math.hypot(k.x - np.x, k.y - np.y) >= 55)) continue;
        if (![...pickups, ...boxes].every(o => o === q || Math.hypot(o.x - np.x, o.y - np.y) >= 22)) continue;
        q.x = np.x; q.y = np.y;
        q.seg = ((Math.floor(segF) % nSeg) + nSeg) % nSeg;
        placed = true; break;
      }
    void placed;
  } };
  gridSweep(); repairSpawns(); gridSweep(); // repair after sweep, then re-clear the grid (680): track3 seed2500 gap was 56.6%
  [...karts].sort((a, b) => rankCompare(a, b, null)).forEach((k, i) => k.position = i + 1);
  const countdown = Number.isFinite(opts.countdown) ? clamp(opts.countdown, 0, 10) : 3.2;
  return {
    trackIdx, track, laps, list, pickups, boxes, karts, slicks: [], time: 0,
    countdown, started: countdown === 0, // countdown:0 is already racing: stats/HUD must not wait for a step
    events: [], seed: Number.isFinite(seed) ? seed : 12345, randState: rand, rngState: rand.state,
  };
}

// Effective progress: a kart on an extra list lap has travelled further
// but is NOT ahead of a final-lap kart about to check out — it still owes
// a whole lap. Raw progress ranked it P1; effective progress subtracts
// the owed lap(s) so standings/rubber-band/item ranges match who can
// actually finish first.
function effProgress(race, k) {
  const prog = k && Number.isFinite(k.progress) ? k.progress : 0; // NaN progress poisoned every range/rank check
  if (!race || !k || k.finished || !Number.isFinite(k.lap) || !Number.isFinite(race.laps) ||
      !race.track || !Array.isArray(race.track.pts)) return prog;
  // Remaining-distance model (692): an incomplete list owes a lap whether
  // or not the line has been crossed yet. The old formula only subtracted
  // after crossing, so a kart already on its extra lap ranked a whole lap
  // behind one that had not crossed but owed the same lap.
  const nSeg = race.track.pts.length;
  const extra = Math.max(0, k.lap - race.laps); // 734: complete on lap 4/5 ranked ahead of final-lap kart at same physical spot: extra laps travelled are not lead
  if (listComplete(race, k)) return prog - extra * nSeg;
  // 704: the owed lap only exists once checkout is the next line (final
  // or extra lap). Deducting it from lap 1 ranked a physical leader
  // last, fed trailer item odds / rubber-band / freezer ranges off a
  // fiction, and let a final-lap kart farm P8 odds then grab the last
  // grocery: 37% of sampled autopilot rankings disagreed with physics.
  if (extra > 0) return prog - Math.max(1, extra) * nSeg; // 734: incomplete owes one lap until extra laps themselves exceed it (692 continuity kept)
  // 994: full-lap deduction at final-lap entry jumped effProgress a whole
  // lap in one step (35% of karts enter the last lap incomplete): rank
  // flipped vs a complete kart nearly a lap behind and rubber-band
  // snapped +-3%. Ramp the owed lap over the last two laps instead:
  // deduction slope 0.5, eff still grows, continuous at checkout.
  const ramp = clamp((prog - (race.laps - 2) * nSeg) / (2 * nSeg), 0, 1);
  return prog - ramp * nSeg;
}
function rankCompare(a, b, race) {
  const af = !!(a && a.finished), bf = !!(b && b.finished); // a null entry must not crash sorting
  if (af !== bf) return af ? -1 : 1; // finished always ahead, any finish time
  if (af && bf && a.finishTime !== b.finishTime)
    return a.finishTime - b.finishTime;
  if (af && bf) { const sa = Number.isInteger(a._finishSeq) ? a._finishSeq : 99,
      sb = Number.isInteger(b._finishSeq) ? b._finishSeq : 99;
    if (sa !== sb) return sa - sb; } // at the 3600s cap finishTimes collide: crossing order, not idx, ranks
  const pa = effProgress(race, a), pb = effProgress(race, b);
  if (pb !== pa) return pb - pa;
  return (a && Number.isFinite(a.idx) ? a.idx : 99) - (b && Number.isFinite(b.idx) ? b.idx : 99); // exact ties are deterministic, never sort-order luck
}
function listComplete(race, kart) {
  if (!race || !Array.isArray(race.list) || !kart) return false;
  // got is derived from the cart: a corrupt/non-Set got must not crash or lie
  const carried = Array.isArray(kart.cart) ? kart.cart
    : (kart.got && typeof kart.got.has === 'function' ? null : []);
  return race.list.every(id => carried ? carried.includes(id) : kart.got.has(id));
}
function missing(race, kart) {
  if (!race || !Array.isArray(race.list) || !kart) return [];
  const carried = Array.isArray(kart.cart) ? kart.cart
    : (kart.got && typeof kart.got.has === 'function' ? null : []);
  return race.list.filter(id => !(carried ? carried.includes(id) : kart.got.has(id)));
}
// Segment distance along the loop (forward): items/pickups must not act
// through the shelves from a parallel aisle that is physically close but
// several segments away around the store.
function segForward(race, fromSeg, toSeg) {
  const n = race.track.pts.length;
  return (((toSeg - fromSeg) % n) + n) % n;
}
// 839: signed physical gap in checkpoint units along the loop, lap-blind:
// raw progress carries the lap count, so a final-lap kart and an extra-lap
// kart side by side on the final straight were a whole lap apart to the
// freezer/peel range checks and could never hit each other.
function physGap(race, a, b) {
  const n = race.track.pts.length;
  const pos = o => { const d = trackDist(race.track, o.x, o.y); return d.seg + d.t; };
  let g = (((pos(b) - pos(a)) % n) + n) % n;
  if (g > n / 2) g -= n;
  return g;
}
// The leg a kart is actually racing (wp-1 -> wp). Interaction guards and
// shelf walls must use this, never the nearest aisle: on Bakery Bends the
// parallel return aisle is 168px away, so nearest-aisle logic let karts
// drive through the shelves, collect later-leg groceries and spin on
// later-leg slicks without ever driving the loop to them.
function racingSeg(race, k) {
  const n = race.track.pts.length;
  const wp = k && Number.isFinite(k.wp) ? Math.floor(k.wp) : 0;
  return ((wp - 1) % n + n) % n;
}
// Distance to the legs a kart may legitimately occupy: previous (just
// banked a checkpoint), racing, and next (turning the corner). A parallel
// aisle several legs away is behind shelf walls, not open floor.
function legDist(race, k, x, y) {
  const track = race.track, n = track.pts.length;
  const wp = k && Number.isFinite(k.wp) ? Math.floor(k.wp) : 0;
  let best = { d: 1e9, x, y, seg: racingSeg(race, k), t: 0 };
  for (const leg of [wp - 2, wp - 1, wp]) {
    const i = ((leg % n) + n) % n;
    const r = segDist(x, y, track.pts[i], track.pts[(i + 1) % n]);
    if (r.d < best.d) best = { d: r.d, x: r.x, y: r.y, seg: i, t: r.t };
  }
  return best;
}

// Progress in checkpoint units, continuous across an early bank: the
// wide proximity radius banks a checkpoint up to 185px before the
// point (AI hunt/target timing depends on it), but progress used to
// jump from wp-2+0.35 to wp-1+0 in one step, ranking the banker ahead
// of a rival physically closer to the checkpoint. While the kart is
// still nearest the previous leg, progress stays on that leg's
// fraction; once it is nearest the racing leg, the new fraction wins.
function progressOf(race, k) {
  const track = race.track, n = track.pts.length;
  const wp = Number.isFinite(k.wp) ? Math.floor(k.wp) : 0;
  const pa = track.pts[((wp - 1) % n + n) % n], pb = track.pts[wp % n];
  // Unclamped projection onto the racing leg: the old nearest-segment
  // switch between previous-leg and racing-leg fractions jumped up to
  // 0.59 checkpoint units for a 1px move on a wide line (position,
  // box odds, freezer range and stuck timing all read progress).
  // A linear projection is continuous everywhere; just after an early
  // bank it is legitimately negative, which is exactly the ranking
  // continuity the bank needs.
  const dx = pb.x - pa.x, dy = pb.y - pa.y, L2 = dx * dx + dy * dy || 1;
  const tRaw = ((k.x - pa.x) * dx + (k.y - pa.y) * dy) / L2;
  return (wp - 1) + clamp(tRaw, -1, 1);
}

// AI item discipline: never waste a freezer with nobody in range, never
// drop a slick with nobody behind, boost on straights, shield promptly.
function aiShieldThreat(race, k) { // 1062: AI raised shield instantly, 53% expired unused; wait for a threat or a long hold
  if (!race || !race.track || !Array.isArray(race.karts)) return true;
  if ((k.itemHeldT || 0) >= 5) return true;
  const behind = race.karts.some(o => o && o !== k && !o.finished &&
    physGap(race, o, k) > 0 && physGap(race, o, k) < 0.9 &&
    Math.hypot(o.x - k.x, o.y - k.y) < 700);
  if (behind) return true;
  return Array.isArray(race.slicks) && race.slicks.some(q => q && q.owner !== k.idx &&
    Math.hypot(q.x - k.x, q.y - k.y) < 300 &&
    (q.x - k.x) * Math.cos(k.angle) + (q.y - k.y) * Math.sin(k.angle) > 0);
}
function aiShouldUseItem(race, k, diff) {
  if (!k || !POWER_ITEMS.some(i => i.id === k.item) || k.finished || !(k.spin <= 0.02)) return false; // unknown item / NaN spin returned true (678) // exported API: a null kart/race must not crash the caller; a spin expiring this step fires like the player's press does after the spin tick
  if (race && race.countdown > 0) return false; // no item fires on the grid
  if (k.item === 'shield') return !(k.shield > 0) && !(k.grace > 0.3) && aiShieldThreat(race, k); // 1062 // 690: AI re-raised a second shield the step after a save (permanent double shield); grace delay gives rivals a window
  if (k.item === 'coupon') {
    if (k.boost > 0 || k.chill > 0 || k.off || k.reverseT > 0 || k.wrongWay ||
        !(k.speed >= 80) || Math.abs(Number.isFinite(diff) ? diff : 0) >= 0.45) return false; // never stack on a boost, boost into a turn, or waste it chilled/off-aisle/reversing/from a standstill/wrong-way: speed was never actually checked
    // The target point can look straight while a hard checkpoint turn
    // is 200px ahead: boosting there just orbits the shelves faster.
    if (race && race.track && Array.isArray(race.track.pts) && race.track.pts.length &&
        Number.isFinite(k.x) && Number.isFinite(k.y)) {
      const pts = race.track.pts, n = pts.length;
      const wp = Number.isFinite(k.wp) ? Math.floor(k.wp) : 0;
      const segAng = i => { const A = pts[((i % n) + n) % n], B = pts[(((i + 1) % n) + n) % n];
        if (!A || !B || !Number.isFinite(A.x) || !Number.isFinite(A.y) ||
            !Number.isFinite(B.x) || !Number.isFinite(B.y)) return 0; // corrupt points must not throw
        return Math.atan2(B.y - A.y, B.x - A.x); };
      const turn = Math.abs(angDiff(segAng(wp), segAng(wp - 1)));
      const wpPt = pts[((wp % n) + n) % n];
      if (!wpPt || !Number.isFinite(wpPt.x) || !Number.isFinite(wpPt.y)) return true;
      const toWp = Math.hypot(k.x - wpPt.x, k.y - wpPt.y);
      const legAng = segAng(wp - 1);
      const ahead = (wpPt.x - k.x) * Math.cos(legAng) + (wpPt.y - k.y) * Math.sin(legAng) > 0;
      // window, not just proximity: a checkpoint already behind (stale wp)
      // or <120px ahead (boost carries through onto the next straight)
      // must not hold the coupon
      if (turn > 0.55 && ahead && toWp >= 120 && toWp < 280) return false;
    }
    return true;
  }
  if (k.reverseT > 0 || k.wrongWay || k.off) return false; // 865: peel/freezer fired while reversing/wrong-way/off-aisle (coupon already gated)
  if (!race || !race.track || !Array.isArray(race.track.pts) || !race.track.pts.length ||
      !Array.isArray(race.karts)) return false; // freezer/peel need a real field to judge range
  const physSeg = o => trackDist(race.track, o.x, o.y).seg; // physical leg: an early bank inflates racingSeg a leg past where the kart actually is, and the freezer guard whiffed a target in plain range
  const kSeg = physSeg(k); // 839: range is the lap-blind physical gap, not raw progress (extra-lap boundary whiffed point-blank targets)
  if (k.item === 'freezer') return race.karts.some(o => o && o !== k && !o.finished && // a null field entry must not crash the exported check
    o.spin <= 1 / 60 + 1e-9 && o.chill <= 1 / 60 + 1e-9 && !(o.grace > 0) && !o._graceStart && // grace expiring this step still blocks execution (_graceStart): firing wasted the blast // blast skips spinning/chilled/grace karts: firing at only those wastes it; a spin/chill expiring this fixed step (1/60) is a real target, 0.02s still blocks
    physGap(race, k, o) > 0 && physGap(race, k, o) < 1.6 &&
    segForward(race, kSeg, physSeg(o)) <= 1 && // not through shelves: seg+2 on a serpent is the parallel return aisle, 300px away through the shelf block
    Math.hypot(o.x - k.x, o.y - k.y) < 750);
  if (k.item === 'peel') return race.karts.some(o => o && o !== k && !o.finished && o.spin <= 0.12 && !(o.grace > 0.12) && // a spin/grace expiring before the slick arms (0.12s) is a real target, not a wasted peel
     physGap(race, o, k) > 0.03 && physGap(race, o, k) < 1.2 && // 839: lap-blind gap: a lapped tailgater physically behind never got slicked
    segForward(race, physSeg(o), kSeg) <= 2 && // rival truly behind on this aisle, not parallel
    Math.hypot(o.x - k.x, o.y - k.y) > 15 + Math.max(0, o.speed || 0) * 0.02 && // 1019: old 55+speed*.05 gate excluded point-blank tailgaters (58px contact) though slick radius 40 still hits; only staging overlap blocked
    Math.hypot(o.x - k.x, o.y - k.y) < 650); // progress-close on a parallel aisle is not behind you
  return true;
}

// Reset point: projection onto the segment the kart is actually racing
// (wp-1 -> wp), never the nearest segment in the store. Resetting to the
// nearest centreline let a kart cut the infield toward a later aisle and
// teleport-bank its checkpoint; this can only put you back on your own leg.
function resetPoint(race, k) {
  if (!race || !race.track || !Array.isArray(race.track.pts) || !race.track.pts.length || !k)
    return { x: 0, y: 0, ang: 0 };
  const track = race.track, n = track.pts.length;
  const wp = Number.isFinite(k.wp) ? Math.floor(k.wp) : 0; // a fractional wp indexed pts[1.5] and crashed
  const a = track.pts[((wp - 1) % n + n) % n], b = track.pts[((wp % n) + n) % n];
  if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y) ||
      !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(track.width))
    return { x: 0, y: 0, ang: 0 }; // corrupt geometry/width: safe origin, never throw
  const segLen = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const tMax = clamp(1 - (track.width * 1.02) / segLen, 0.04, 0.92);
  // Cap by physical progress, not just leg fraction: after an early
  // bank the kart is still BEFORE the checkpoint, and projecting onto
  // the racing leg teleported it 158-191px forward to the leg start
  // (reset as a corner-skip, 4s cooldown). A kart that reversed far
  // behind its racing leg teleported up to 614px. Reset onto the
  // centreline at the progress actually driven, previous leg included.
  const driven = Number.isFinite(k.x) && Number.isFinite(k.y)
    ? progressOf(race, k) : (wp - 1);
  const target = Math.min(driven, (wp - 1) + tMax);
  const segIdx = Math.floor(target), t = clamp(target - segIdx, 0, 1);
  const sa = track.pts[((segIdx % n) + n) % n], sb = track.pts[(((segIdx + 1) % n) + n) % n];
  if (!sa || !sb || !Number.isFinite(sa.x) || !Number.isFinite(sa.y) ||
      !Number.isFinite(sb.x) || !Number.isFinite(sb.y)) return { x: 0, y: 0, ang: 0 };
  return { x: sa.x + (sb.x - sa.x) * t, y: sa.y + (sb.y - sa.y) * t,
           ang: Math.atan2(sb.y - sa.y, sb.x - sa.x) };
}

// Dropped / swapped-out groceries land back in the aisle as delayed
// pickups (never buried in the shelves, never accumulating without bound).
function spawnDropped(race, k, gid) {
  // trail the direction of travel: reversing, "behind the nose" is the
  // path you are backing into, and the drop lands under your own wheels
  const back = (k.vx * Math.cos(k.angle) + k.vy * Math.sin(k.angle)) < -30 ? 72 : -72; // current velocity, not step-start k.speed: crossing -30 this step dropped into the reversing path (606)
  let x = k.x + Math.cos(k.angle) * back, y = k.y + Math.sin(k.angle) * back;
  const sd = legDist(race, k, x, y), sWall = race.track.width / 2 + 40; // own aisle band: nearest-aisle clamp could park the drop through the shelves on a parallel leg
  if (sd.d > sWall) { x = sd.x + (x - sd.x) / sd.d * sWall; y = sd.y + (y - sd.y) / sd.d * sWall; }
  const dyn = race.pickups.filter(q => q.dropped);
  if (dyn.length >= 32) {
    // evict decoys before list copies, taken before available within
    // each class: every fresh drop is taken for 2.5s, so taken-first
    // deleted the arming list backup and kept 32 available decoys
    const old = dyn.find(q => q.taken && !race.list.includes(q.gid)) ||
      dyn.find(q => !race.list.includes(q.gid)) ||
      dyn.find(q => q.taken) || dyn[0];
    race.pickups.splice(race.pickups.indexOf(old), 1);
  }
  let stack = 0; while (stack < 12 && race.pickups.some(q => q.dropped && Math.hypot(q.x - (x + Math.cos(k.angle + Math.PI / 2) * stack * 26), q.y - (y + Math.sin(k.angle + Math.PI / 2) * stack * 26)) < 20)) stack++; x += Math.cos(k.angle + Math.PI / 2) * stack * 26; y += Math.sin(k.angle + Math.PI / 2) * stack * 26; // 864: radius count fell back at 4th drop, exact stack; find free slot
  { const sd2 = legDist(race, k, x, y); if (sd2.d > sWall) { x = sd2.x + (x - sd2.x) / sd2.d * sWall; y = sd2.y + (y - sd2.y) / sd2.d * sWall; } } // 752: stack offset after wall clamp landed on carpet, sanitize re-stacked it
  race.pickups.push({ x, y, gid, taken: 1, respawn: 2.5, dropped: true, life: 30, rearmKart: k.idx, rearmMask: 1 << k.idx,
    seg: racingSeg(race, k) }); // own leg, not nearest: at the aisle edge toward a parallel leg (168px away on Bakery Bends) the nearest centreline is through the shelves, and the drop became uncollectable from its own aisle
}

// Make room for a missing list item in a full cart by dumping the
// minimum total weight that fits it (subset-sum over tenths of a kg).
// Dumping heaviest-first threw a 7kg dumbbell overboard to fit a 0.4kg
// baguette when a 0.5kg noodle brick was aboard. Sole copies of ticked
// list items are protected. Returns dumped grocery ids, or null when
// even dumping everything dumpable cannot make room (cart untouched).
function makeRoomFor(race, k, gKg) {
  const need = k.kg + gKg - CART_CAP_KG;
  if (need <= 1e-9) return [];
  const counts = {};
  for (const cid of k.cart) counts[cid] = (counts[cid] || 0) + 1;
  const items = [];
  k.cart.forEach((cid, ci) => {
    if (!(race.list.includes(cid) && counts[cid] === 1))
      items.push({ ci, cid, w: Math.round(GROCERIES[cid].kg * 10),
        dup: race.list.includes(cid) ? 1 : 0 }); // duplicate list copy: a backup worth keeping on ties
  });
  const need10 = Math.ceil(need * 10 - 1e-9);
  const total = items.reduce((a, it) => a + it.w, 0);
  if (total < need10) return null;
  const cap = Math.min(total, need10 + 70); // optimal dump < need + heaviest item
  // Snapshot predecessor objects, never sum indices: dp[s] can be
  // replaced by a fewer-dups path after dp[s + w] was built on it, and
  // reconstructing through the replaced entry dumped the wrong subset
  // (measured: carts left over the 34kg cap, or 10kg dumped to fit 4kg).
  const dp = new Array(cap + 1).fill(null); dp[0] = { prev: null, item: null, dups: 0 };
  for (const it of items)
    for (let s = cap - it.w; s >= 0; s--)
      // minimum dumped weight first; on an exact tie dump decoys, not
      // the duplicate list copy that is your backup if you drop the sole
      if (dp[s] && (!dp[s + it.w] || dp[s].dups + it.dup < dp[s + it.w].dups))
        dp[s + it.w] = { prev: dp[s], item: it, dups: dp[s].dups + it.dup };
  let sum = need10;
  while (sum <= cap && !dp[sum]) sum++;
  if (sum > cap) return null;
  const chosen = [];
  for (let node = dp[sum]; node && node.item; node = node.prev) chosen.push(node.item);
  chosen.sort((a, b) => b.ci - a.ci);
  const dumped = chosen.map(it => k.cart.splice(it.ci, 1)[0]);
  k.kg = k.cart.reduce((a, cid) => a + GROCERIES[cid].kg, 0);
  return dumped;
}

// Corrupt/staged kart state must never poison a race forever: a NaN
// position used to stay NaN (trackDist guards its own output, but the
// kart itself never recovered). Recover onto the racing leg.
function sanitizeKart(race, k, idx) {
  const nSeg = race.track.pts.length;
  if (idx !== undefined) { k.idx = idx; k.isPlayer = idx === 0; } // identity is the slot: nameplate/cache/points index by it
  if (!RACERS[k.idx]) k.idx = 0;
  k.name = RACERS[k.idx].name; // identity is the slot: a corrupt/huge name or
  k.color = RACERS[k.idx].color; // invalid colour must not reach nameplates/render
  // a NaN lap could never finish (lap>=laps is false, lap++ stays NaN);
  // an unknown item id was silently consumed by use-item
  k.lap = Number.isFinite(k.lap) ? clamp(Math.floor(k.lap), 1, 99) : 1;
  if (!Number.isFinite(k.wp) || k.wp < 0) k.wp = 0; else k.wp = Math.floor(k.wp); // fractional wp floor-recovers like every other export (624): zeroing it restarted a final-lap kart
  // wp=100000 ranked P1, so a staged jump is capped; but the old flat
  // (laps+2)-lap cap softlocked a kart that organically drove a third
  // extra list lap: sanitize truncated wp every step and the checkout
  // crossing could never bank. Organic wp grows by at most one
  // checkpoint per step, so trust progression from the last sanitized
  // value, still bounded by what race time could physically produce.
  const wpBase = ((Number.isFinite(race.laps) ? race.laps : 3) + 2) * nSeg + 1;
  const wpSeen = Number.isInteger(k._wpSeen) && k._wpSeen >= 0 ? k._wpSeen : 0;
  const wpTimeCap = wpBase + Math.ceil((Number.isFinite(race.time) ? Math.max(0, race.time) : 0) * 2) + nSeg;
  k.wp = Math.min(k.wp, Math.max(wpBase, Math.min(wpSeen + 1, wpTimeCap)));
  k._wpSeen = k.wp;
  // lap is derived from checkpoints banked, never trusted on its own:
  // lap 99 with wp 1 ranked last forever, lap 1 with wp 25 claimed a
  // finish it had not driven. Finished karts crossed pts[0] last, so
  // their lap is one less than the unfinished formula at wp%nSeg===1.
  k.lap = k.wp === 0 ? 1
    : Math.floor(((k.finished && k.wp % nSeg === 1 ? k.wp - 1 : k.wp) - 1) / nSeg) + 1;
  if (!Array.isArray(k.cart)) k.cart = [];
  // string ids ('1') passed GROCERIES[cid] but failed list.includes():
  // the sole list copy became droppable and the list never completed
  k.cart = k.cart.filter(cid => Number.isInteger(cid) && GROCERIES[cid]);
  if (k.cart.length > 128) { // a corrupt 100k cart hung the cap-trim loop; 128 light items already exceed 34kg
    const keep = race.list.filter(id => k.cart.includes(id));
    for (const cid of k.cart) { if (keep.length >= 128) break; keep.push(cid); }
    k.cart = keep.slice(0, 128);
  }
  k.kg = k.cart.reduce((a, cid) => a + GROCERIES[cid].kg, 0);
  while (k.kg > CART_CAP_KG + 1e-9) { // corrupt/staged carts (epsilon: an exactly-34.0kg cart is legal, float sum 34.00000000000001 is not overload) must obey the same hard cap as pickups
    const counts = {};
    for (const cid of k.cart) counts[cid] = (counts[cid] || 0) + 1;
    let bestIdx = -1, bestKg = -1;
    k.cart.forEach((cid, ci) => {
      const protectedItem = race.list.includes(cid) && counts[cid] === 1;
      if (!protectedItem && GROCERIES[cid].kg > bestKg) { bestKg = GROCERIES[cid].kg; bestIdx = ci; }
    });
    if (bestIdx < 0) break;
    k.kg -= GROCERIES[k.cart.splice(bestIdx, 1)[0]].kg;
  }
  k.kg = k.cart.reduce((a, cid) => a + GROCERIES[cid].kg, 0);
  // got is derived from the cart: sole list copies can never be dropped,
  // so a ticked item not in the cart (or carried but unticked) is corrupt
  k.got = new Set(k.cart.filter(cid => race.list.includes(cid)));
  const caps = { boost: 2.2, chill: 2.5, shield: 8, spin: 1.1, drift: 1, driftCharge: 5,
    resetCd: 8, dropCd: 0.8, contactCd: 0.6, boxCd: 6, driftTime: 3600, contact: 999,
    stuck: 10, reverseT: 0.85, listDoneAt: 3600, warnedLap: 99, grace: 2 };
  for (const f of Object.keys(caps)) // a 1e9 timer was a permanent boost/shield/spin
    k[f] = Number.isFinite(k[f]) && k[f] > 0 ? Math.min(k[f], caps[f]) : 0;
  k.contact = Math.floor(k.contact); // contact is a count: a staged 2.7 farmed the achievement maths
  if (!POWER_ITEMS.some(i => i.id === k.item)) k.item = null;
  k.skill = RACERS[k.idx].skill; // skill is identity too: a staged 1.1 made an AI faster than designed
  k.aiLat = Number.isFinite(k.aiLat) ? clamp(k.aiLat, -60, 60) : 0;
  if (!Number.isFinite(k.aiErr)) k.aiErr = 0;
  if (!Number.isFinite(k.progress)) k.progress = k.wp - 1;
  if (!Number.isFinite(k.finishTime) || k.finishTime < 0) k.finishTime = 0;
  k.finishTime = Math.min(k.finishTime, 3600); // a 1e9 finish time poisoned progress/results/best
  // a finish is only real at/after the final lap with the list complete
  // and a positive time: finished+finishTime 0 ranked P1 from the grid
  if (k.finished && (!(k.finishTime > 0) || k.finishTime > race.time || k.lap < race.laps || !listComplete(race, k) ||
      k.wp % nSeg !== 1 || k.wp < race.laps * nSeg + 1)) { // a finish in the future has not happened; a real checkout leaves wp at laps*n+1 (or an extra lap later), a mid-lap finished flag is corrupt (605)
    k.finished = false; k.finishTime = 0;
  }
  k.finished = !!k.finished;
  if (!k.finished) { k.finishTime = 0; delete k._finishSeq; delete k._finishAt; } // an unfinished kart has no finish time to rank/save
  else { k.spin = 0; k.boost = 0; k.chill = 0; k.shield = 0; k.drift = 0;
    k.driftCharge = 0; k.wrongWay = false; k.off = false; k.item = null;
    k.resetCd = 0; k.dropCd = 0; k.boxCd = 0; k.contactCd = 0; k.grace = 0; k.boxRearm = false; k.boxRearmAt = [];
    k.reverseT = 0; k.stuck = 0; k.wrongWarned = false; } // checkout ends the chaos, staged or real
  k.warnedLap = Math.min(k.warnedLap, Math.max(0, k.lap - 1)); // warnedLap===lap blocked extra-lap counting forever
  if (!listComplete(race, k)) k.listDoneAt = 0; // a fake list-done stamp with an incomplete cart is corrupt
  else if (k.finished && (!(k.listDoneAt > 0) || k.listDoneAt > k.finishTime))
    k.listDoneAt = k.finishTime; // the list was done by checkout, not at results time / after the finish
  else if (!(k.listDoneAt > 0) && race.time > 0) k.listDoneAt = race.time;
  if (!Number.isFinite(k.bestProgress) || k.bestProgress > k.lap * nSeg + 2) k.bestProgress = -99;
  if (!Number.isFinite(k.lastProgressT) || k.lastProgressT < 0) k.lastProgressT = 0;
  k.lastProgressT = Math.min(k.lastProgressT, Number.isFinite(race._elapsed) ? race._elapsed : race.time); // a future stamp disabled the stuck reset
  if (k.listDoneAt > race.time) k.listDoneAt = listComplete(race, k) ? race.time : 0;
  if (![k.x, k.y, k.vx, k.vy, k.angle].every(Number.isFinite) ||
      trackDist(race.track, k.x, k.y).d > race.track.width / 2 + 470) {
    // far-away finite positions wall-clamped/teleported onto the track edge
    const p = pointAt(race.track, k.wp - 0.5, 0);
    k.x = p.x; k.y = p.y; k.angle = p.ang; k.vx = 0; k.vy = 0; k.spin = 0;
  }
  // progress is derived state, never trusted: a staged 9999 ranked P1 in
  // standings without driving, exactly like the fake-finish bug. It is
  // checkpoints banked plus the fraction of the leg being raced (the
  // same formula stepOnce recomputes after movement), or pure finish
  // time once checked out.
  if (k.finished) k.progress = 10000 - k.finishTime;
  else k.progress = progressOf(race, k); // continuous across an early checkpoint bank (345)
  const vMag = Math.hypot(k.vx, k.vy);
  if (vMag > 1200) { k.vx *= 1200 / vMag; k.vy *= 1200 / vMag; } // collision impulses cannot launch a kart to orbit
  k.angle = angDiff(k.angle, 0); // normalize: spin/steer must not grow angle without bound
  k.speed = k.vx * Math.cos(k.angle) + k.vy * Math.sin(k.angle); // AI/reverse read speed before it is recomputed
  if (!Number.isFinite(k.fullWarnAt) || k.fullWarnAt > (race._elapsed || race.time)) k.fullWarnAt = -99; // future/Infinity muted the warning
  if (!Number.isFinite(k.itemWarnAt) || k.itemWarnAt > (race._elapsed || race.time)) k.itemWarnAt = -99;
  if (!Number.isFinite(k.boxWarnAt) || k.boxWarnAt > (race._elapsed || race.time)) k.boxWarnAt = -99; // separate throttle: held-warning must not mute the refill warning
  for (const f of ['resetWarnAt','dropWarnAt','useWarnAt'])
    if (!Number.isFinite(k[f]) || k[f] > (race._elapsed || race.time)) k[f] = -99; // blocked-event throttles (415)
  k.off = !!k.off; k.wrongWay = !!k.wrongWay; k.wrongWarned = !!k.wrongWarned; k.boxRearm = !!k.boxRearm; // staged truthy strings reached HUD/stats
  k.itemHeldT = Number.isFinite(k.itemHeldT) ? clamp(k.itemHeldT, 0, 14) : 0; // 740: -1e9 disabled expiry, 1e9 instant-expired
  if (!(k.driftCharge > 0) || !Number.isFinite(k._driftStartAng)) { k.driftCharge = 0; delete k._driftStartAng; }
  k._driftCd = Number.isFinite(k._driftCd) ? clamp(k._driftCd, 0, 2.5) : 0; // 976: staged 1e9 cooldown disabled drift forever
  k._aiDrift = !!k._aiDrift; // staged charge+start angle paid boost without drifting
  if (Number.isInteger(k._finishSeq) && k._finishSeq <= 0) k._finishSeq = 99; // 775: seq 0/negative jumped photo-finish queue (real seq starts at 1)
  k.boxRearmAt = (Array.isArray(k.boxRearmAt) ? k.boxRearmAt : [])
    .filter(q => q && Number.isFinite(q.x) && Number.isFinite(q.y) && Math.hypot(q.x - k.x, q.y - k.y) < 400).slice(0, 40) // 740: far anchor (9999,9999) cleared rearm while standing on box // 8-anchor truncation dropped the box under the kart: rearm cleared without leaving
    .map(q => ({ x: q.x, y: q.y })); // corrupt rearm anchors must not crash the clear check
  k.position = Number.isInteger(k.position) ? clamp(k.position, 1, 8) : 8;
}

// Corrupt race-level state (NaN countdown/time/laps, invalid pickup ids)
// must recover too: NaN countdown left started=false forever, and a bad
// grocery id crashed the pickup/render path on GROCERIES[gid].
function sanitizeRace(race) {
  const geomBad = !TRACKS.includes(race.track) || !Array.isArray(race.track.pts) || race.track.pts.length < 6 || race.track.pts.length > 10 ||
      !Number.isFinite(race.track.width) || race.track.width < 100 || race.track.width > 300 ||
      race.track.pts.some(q => !q || !Number.isFinite(q.x) || !Number.isFinite(q.y) ||
        Math.abs(q.x) > 3000 || Math.abs(q.y) > 3000) ||
      race.track.pts.some((q, i, arr) => { const c = arr[(i + 1) % arr.length];
        const segLen = Math.hypot(c.x - q.x, c.y - q.y);
        return segLen < 120 || segLen > 1400; }); // degenerate/huge/tiny geometry teleported karts and broke the camera
  if (geomBad) { // NaN pts/width, or a cloned/custom track missing laps/name/theme, poisoned walls/camera/HUD and could softlock laps
    const ti = Number.isFinite(race.trackIdx) ? clamp(Math.floor(race.trackIdx), 0, TRACKS.length - 1) : 0;
    race.track = TRACKS[ti]; race.trackIdx = ti;
  }
  if (!Array.isArray(race.events) || race.events === race.karts || race.events === race.pickups ||
      race.events === race.boxes || race.events === race.slicks) race.events = []; // cross-array alias: events.length=0 emptied the whole field (678)
  race.events = race.events.filter(e => e && typeof e.type === 'string'); // 777: null/string events survived sanitize and could crash a frontend reader
  if (race.events.length > 512) race.events = race.events.slice(-512); // corrupt event flood must not stall a frame
  race._finishSeq = Number.isInteger(race._finishSeq) ? Math.max(0, race._finishSeq) : 0; // 775: negative race seq minted seq -4 then jumped to 99
  const knownTrack = TRACKS.indexOf(race.track);
  race.trackIdx = knownTrack >= 0 ? knownTrack
    : (Number.isFinite(race.trackIdx) ? clamp(Math.floor(race.trackIdx), 0, TRACKS.length - 1) : 0); // index and geometry must agree
  if (!Number.isFinite(race.countdown) || race.countdown < 0) race.countdown = 0;
  race.countdown = Math.min(race.countdown, 10);
  if (!Number.isFinite(race.time) || race.time < 0) race.time = 0;
  race.time = Math.min(race.time, 3600);
  if (race.countdown === 0) race.started = true; // countdown:0 races never set started, stats stayed gated off
  else race.started = false; // a staged started=true during countdown counted grid staging as racing
  race.laps = Number.isFinite(race.laps) ? clamp(Math.floor(race.laps), 1, 9) : race.track.laps;
  race.list = [...new Set((Array.isArray(race.list) ? race.list : [])
    .filter(id => Number.isInteger(id) && GROCERIES[id]))];
  for (const g of [...GROCERIES].sort((a,b)=>a.kg-b.kg)) { if (race.list.length >= LIST_SIZE) break; // 776: id-order fill rebuilt a 24.1kg list past the 9-21kg bound; lightest fill keeps corrupt recovery playable
    if (!race.list.includes(g.id)) race.list.push(g.id); }
  race.list = race.list.slice(0, LIST_SIZE); // a corrupt 20-item list overflowed the HUD and could never complete
  const saneXY = q => Number.isFinite(q.x) && Number.isFinite(q.y) &&
    Math.abs(q.x) <= 10000 && Math.abs(q.y) <= 10000;
  // Pickups/boxes/slicks must live where a kart can reach them: the old
  // +200 allowance kept spawns 150px past the centreline that no kart
  // (wall-clamped at width/2+70, pickup radius 46) could ever collect.
  // Clamp into the reachable band and derive the segment tag from the
  // clamped position: a wrong-but-integer seg tag made a grocery sitting
  // under the kart uncollectable through the through-shelves guard.
  const clampToAisle = q => {
    const maxD = race.track.width / 2 + 40, pts = race.track.pts;
    // A valid tag whose segment is within the reachable band wins over
    // the nearest centreline: a drop/slick at the edge of its own
    // aisle toward a parallel leg is nearer that leg's centreline,
    // and re-tagging it there made it act through the shelves. It is
    // also the fast path: sanitize runs every step, and the nearest-
    // centreline search over every leg for every spawn was pure waste
    // when the tag already proves the spawn is in band (nearest
    // distance can only be smaller). A wrong tag still derives below.
    const tagged = Number.isInteger(q.seg) && q.seg >= 0 && q.seg < pts.length
      ? segDist(q.x, q.y, pts[q.seg], pts[(q.seg + 1) % pts.length]).d : 1e9;
    if (tagged <= maxD) return;
    const td = trackDist(race.track, q.x, q.y);
    if (td.d > maxD && td.d > 0) { q.x = td.x + (q.x - td.x) / td.d * maxD;
      q.y = td.y + (q.y - td.y) / td.d * maxD;
      q.seg = trackDist(race.track, q.x, q.y).seg; } // clamped spot may sit on another leg
    else q.seg = td.seg;
  };
  race.pickups = (Array.isArray(race.pickups) ? race.pickups : [])
    .filter(q => q && Number.isInteger(q.gid) && GROCERIES[q.gid] && saneXY(q));
  for (const q of race.pickups) { q.taken = q.taken ? 1 : 0; q.dropped = !!q.dropped;
    q.rearmKart = Number.isInteger(q.rearmKart) && q.rearmKart >= 0 && q.rearmKart < 8 ? q.rearmKart : -1;
    q.rearmMask = (Number.isInteger(q.rearmMask) ? q.rearmMask & 255 : 0) | (q.rearmKart >= 0 ? 1 << q.rearmKart : 0); // per-kart rearm: one collector overwriting rearmKart let a parked rival farm alternate respawns
    // a 1e9 respawn meant that spawn (maybe a list item) never came back
    q.respawn = Number.isFinite(q.respawn) && q.respawn > 0 ? Math.min(q.respawn, 6) : 0; // design respawn is 6s: a staged 99 delayed a list spawn past its design
    if (q.taken && q.respawn <= 0) q.taken = 0; // taken with no timer is available, not invisible forever
    q.life = q.dropped ? (Number.isFinite(q.life) ? clamp(q.life, 0, 30) : 30) : undefined; // 751: NaN/1e9 dropped life was immortal farmable weight
    clampToAisle(q); }
  race.pickups = [...new Set(race.pickups)]; // a duplicated reference aged its respawn once per copy
  if (race.pickups.length > 96) { // base spawns + dropped cap is 62; corrupt floods stall step/render
    // one available copy of EVERY list id first: 96 copies of list[0]
    // used to slice away list[1..5] entirely (unwinnable), even though
    // available list pickups as a group were kept ahead of taken ones
    const firstOfId = race.list.map(id =>
      race.pickups.find(q => q.gid === id && !q.taken) ||
      race.pickups.find(q => q.gid === id)).filter(Boolean);
    race.pickups = [...new Set([...firstOfId,
      ...race.pickups.filter(q => race.list.includes(q.gid) && !q.taken),
      ...race.pickups.filter(q => race.list.includes(q.gid) && q.taken),
      ...race.pickups.filter(q => !race.list.includes(q.gid))])].slice(0, 96);
  }
  if (!race.pickups.length) { // corrupt/emptied spawns softlocked the list forever: restore the guarantee
    const nSeg = race.track.pts.length;
    for (let i = 0; i < nSeg * 2; i++) {
      const pt = pointAt(race.track, i / 2 + 0.25, i % 2 ? race.track.width / 4 : -race.track.width / 4);
      race.pickups.push({ x: pt.x, y: pt.y, gid: race.list[i % LIST_SIZE],
        taken: 0, respawn: 0, seg: Math.floor(i / 2) % nSeg });
    }
  }
  for (const id of race.list) if (!race.pickups.some(q => q.gid === id)) {
    // missing a single list id softlocked the list just as surely as an
    // empty spawn table: restore one spawn for every missing id,
    // replacing a taken/decoy spawn when the flood cap is already hit
    const pt = pointAt(race.track, race.list.indexOf(id) + 0.25, 0);
    const spawn = { x: pt.x, y: pt.y, gid: id, taken: 0, respawn: 0,
      seg: race.list.indexOf(id) % race.track.pts.length };
    if (race.pickups.length >= 96) {
      const dupTaken = q => q.taken &&
        race.pickups.filter(o => o.gid === q.gid).length > 1;
      const old = race.pickups.find(q => q.taken && !race.list.includes(q.gid)) ||
        race.pickups.find(dupTaken) ||
        race.pickups.find(q => !race.list.includes(q.gid)) ||
        race.pickups.find(q => q.taken) || race.pickups[0]; // never evict the sole available copy of a list item
      race.pickups.splice(race.pickups.indexOf(old), 1);
    }
    race.pickups.push(spawn);
  }
  race.boxes = (Array.isArray(race.boxes) ? race.boxes : [])
    .filter(q => q && saneXY(q));
  for (const q of race.boxes) { q.taken = q.taken ? 1 : 0;
    q.respawn = Number.isFinite(q.respawn) && q.respawn > 0 ? Math.min(q.respawn, 14) : 0; // 939: sanitize capped 14s box respawn back to 9
    if (q.taken && q.respawn <= 0) q.taken = 0; // same contract as groceries
    clampToAisle(q); }
  race.boxes = [...new Set(race.boxes)]; // duplicated references aged respawns multiple times per step
  if (race.boxes.length > 40) // keep available boxes: a flood of taken boxes must not delete every power-up
    race.boxes = [...race.boxes.filter(q => !q.taken), ...race.boxes.filter(q => q.taken)].slice(0, 40);
  if (!race.boxes.length) { // emptied/corrupt boxes removed every power-up for the whole race
    for (let i = 0; i < race.track.pts.length; i++)
      for (const lat of [-race.track.width / 4, race.track.width / 4]) {
        const pt = pointAt(race.track, i + 0.5, lat);
        race.boxes.push({ x: pt.x, y: pt.y, taken: 0, respawn: 0, seg: i });
      }
  }
  race.slicks = (Array.isArray(race.slicks) ? race.slicks : [])
    .filter(q => q && saneXY(q) &&
      Number.isFinite(q.life) && q.life > 0 &&
      Number.isInteger(q.owner) && q.owner >= 0 && q.owner < 8);
  race.slicks = [...new Set(race.slicks)]; // a duplicated slick aged (and could spin) once per copy
  if (race.slicks.length > 24) race.slicks = race.slicks.slice(-24); // spawn cap applies to staged slicks too
  for (const q of race.slicks) { q.life = Math.min(q.life, 14); // spawned slicks live 14s, not forever
    q.age = Number.isFinite(q.age) && q.age > 0 ? Math.min(q.age, 14) : 0;
    if (q.age + q.life > 14) q.life = Math.max(0, 14 - q.age); // age+life is the 14s design life, not 14s each
    clampToAisle(q); // reachable band + segment tag from position: no spinning through shelves
    q.ownerClear = !!q.ownerClear && q.age > 0; } // age-0 ownerClear spun the owner on its own fresh slick
  race.slicks = race.slicks.filter(q => q.life > 0);
  if (!Array.isArray(race.karts) || race.karts.length !== 8 ||
      race.karts.some(k => !k || typeof k !== 'object') ||
      new Set(race.karts).size !== 8) { // one object in every slot: identity sanitize overwrote it 8x, all karts became MANAGER MAX
    const old = [...new Set((Array.isArray(race.karts) ? race.karts : [])
      .filter(k => k && typeof k === 'object'))].slice(0, 8);
    race.karts = Array.from({ length: 8 }, (_, i) => old[i] || (() => {
      const pt = pointAt(race.track, -0.2 - i * 0.05, 0);
      return { idx: i, name: RACERS[i].name, color: RACERS[i].color, skill: RACERS[i].skill,
        isPlayer: i === 0, x: pt.x, y: pt.y, angle: pt.ang, vx: 0, vy: 0, speed: 0,
        wp: 0, lap: 1, progress: -0.2 - i * 0.05, finished: false, finishTime: 0,
        cart: [], kg: 0, got: new Set(), item: null, boost: 0, chill: 0, shield: 0, spin: 0,
        drift: 0, driftTime: 0, driftCharge: 0, off: false, aiLat: 0, aiErr: 0,
        listDoneAt: 0, warnedLap: 0, contact: 0, stuck: 0, reverseT: 0, bestProgress: -99,
        lastProgressT: 0, wrongWay: false, wrongWarned: false, resetCd: 0, dropCd: 0,
        contactCd: 0, boxCd: 0, grace: 0, boxRearm: false, boxRearmAt: [], fullWarnAt: -99, itemWarnAt: -99, boxWarnAt: -99, position: i + 1 };
    })());
  }
  // a cloned/serialized race loses its RNG closure: box/AI item rolls
  // must recover instead of crashing on race.randState()
  if (typeof race.randState !== 'function')
    race.randState = rng(Number.isFinite(race.rngState) ? race.rngState
      : Number.isFinite(race.seed) ? race.seed : 12345); // cloned race continues its sequence via rngState, never replays from seed
  try { if (Number.isFinite(race.randState.state)) race.rngState = race.randState.state; } catch (e) { race.randState = rng(Number.isFinite(race.rngState) ? race.rngState : 12345); } // a throwing state getter crashed stepRace outside safeRand's guard
}

// A cloned race can carry a randState that throws or returns junk:
// item rolls must recover, never crash the step.
function safeRand(race) {
  try { const v = race.randState(); if (Number.isFinite(race.randState.state)) race.rngState = race.randState.state; if (Number.isFinite(v) && v >= 0 && v < 1) return v; } // out-of-range rolls pinned every item roll to the last table entry forever
  catch (e) { /* fall through to reset */ }
  // a throwing/NaN randState returned a constant 0.5 forever: the AI
  // item gate (roll < dt*0.5) could never pass and AI items locked up
  race.randState = rng(Number.isFinite(race.rngState) ? race.rngState
    : Number.isFinite(race.seed) ? race.seed : 12345);
  const v = race.randState(); race.rngState = race.randState.state;
  return clamp(v, 0, 0.999999);
}

// Arm box rearm against the specific boxes in radius (taken included:
// a rival taking the box used to clear rearm, then its respawn refilled
// the parked kart). Anchored per-box so leaving into a different taken
// box's radius does not keep rearm alive forever.
function armBoxRearm(race, k, radius) {
  const near = race.boxes.filter(b => Math.hypot(k.x - b.x, k.y - b.y) <= (radius || 78));
  if (near.length) { k.boxRearm = true; k.boxRearmAt = near.map(b => ({ x: b.x, y: b.y })); }
}

// Reset landing must not be a free grocery/box or an unavoidable spin
// next step: arm rearm on spawns in radius and grace over slicks.
function armResetLanding(race, k) {
  // arm only spawns inside/near collect radius (625): arming out to 78px
  // blocked a missing item 60px ahead that the kart then drove over
  // without collecting, forcing an extra lap for a legal drive-over
  for (const q of race.pickups)
    if (Math.hypot(k.x - q.x, k.y - q.y) <= 50) q.rearmMask = (q.rearmMask || 0) | (1 << k.idx);
  armBoxRearm(race, k, 50);
  if (race.slicks.some(s2 => s2.life > 0 && Math.hypot(k.x - s2.x, k.y - s2.y) < 58))
    k.grace = Math.max(k.grace || 0, 0.8);
}
// ---------- one fixed step ----------
function stepOnce(race, input, dt) {
  input = input || {};
  // 1066 online multiplayer: input.humans={kartIdx:remoteInput} makes that
  // kart human-driven (host-authoritative netplay); absent = classic AI.
  const humans = (input.humans && typeof input.humans === 'object') ? input.humans : null;
  const humanIn = k => (k.isPlayer && !input.autopilot) ? input
    : (humans && humans[k.idx] && typeof humans[k.idx] === 'object') ? humans[k.idx] : null;
  const isHuman = k => !!humanIn(k);
  const playerClass = k => k.isPlayer || !!(humans && humans[k.idx] && typeof humans[k.idx] === 'object'); // skill/band class: autopilot YOU and remote human both race un-banded at full top speed
  sanitizeRace(race); // before events.length: a cloned race may have no events array
  race.events.length = 0;
  // recover corrupt karts during the countdown too: the renderer draws
  // them on the grid, a NaN kart must not stay invisible until GO
  race.karts.forEach((k, i) => sanitizeKart(race, k, i));
  for (const k of race.karts) { delete k._advanced; delete k._shieldPre;
    delete k._shieldStart; delete k._graceStart; delete k._prevX; delete k._prevY;
    delete k._chillFresh; delete k._resetThisStep; delete k._reversing; } // staged/cloned step transients must not survive a countdown return into the GO step
  [...race.karts].sort((a, b) => rankCompare(a, b, race))
    .forEach((k, i) => k.position = i + 1); // stale position fed HUD + item-box odds (leader odds from P5)
  if (race.countdown > 0) {
    if (dt < race.countdown - 1e-9) { race.countdown -= dt; return race; } // epsilon: exact expiry must start
    dt -= race.countdown; race.countdown = 0; race.started = true;
    race.events.push({ type: 'go' });
    // edge presses made during the countdown must not fire at GO
    // (frontend already clears them; the sim contract now guarantees it)
    input = Object.assign({}, input, { item: false, reset: false, drop: false });
    if (humans) for (const hk of Object.keys(humans))
      if (humans[hk] && typeof humans[hk] === 'object')
        humans[hk] = Object.assign({}, humans[hk], { item: false, reset: false, drop: false });
    if (dt <= 0) return race; // leftover frame time races, it is not discarded
  }
  race.time = Math.min(3600, race.time + dt); // karts already sanitized above: a second pass only froze the finish
  if (!Number.isFinite(race._elapsed) || race._elapsed < race.time ||
      (Number.isFinite(race._elapsedSeen) && race._elapsed > race._elapsedSeen + 1) ||
      (race.time < 3540 && race._elapsed > race.time + 60)) // both clocks forged in sync bypassed the seen-check (626): before the cap, elapsed tracks time
    race._elapsed = (race.time < 3540 && race._elapsed > race.time + 60) ? race.time
      : Number.isFinite(race._elapsedSeen) ? race._elapsedSeen : race.time; // corrupt future _elapsed mass-reset the AI field via the stuck timer; forged seen must not be the reset value (626)
  race._elapsed += dt; race._elapsedSeen = race._elapsed; // uncapped clock: at the 3600 cap race.time froze and stuck-reset/warning throttles died forever
  for (const k of race.karts) { // stamps validated against a forged clock must follow its correction, else stuck-reset/warnings stay muted ~1000s (677)
    if (k.lastProgressT > race._elapsed) k.lastProgressT = race._elapsed;
    for (const f of ['fullWarnAt','itemWarnAt','boxWarnAt','resetWarnAt','dropWarnAt','useWarnAt'])
      if (k[f] > race._elapsed) k[f] = -99;
    if (k._finishAt !== undefined && (!Number.isFinite(k._finishAt) || k._finishAt > race._elapsed)) delete k._finishAt; // forged future _finishAt bypassed cap monotonicity (677)
  }
  const track = race.track, n = track.pts.length;
  // a respawned/dropped grocery rearms for its collector only once they
  // have left its radius: parking on a spawn farmed it every respawn
  for (const q of race.pickups) if (q.rearmMask) {
    for (let i = 0; i < 8; i++) if (q.rearmMask & (1 << i)) {
      const owner = race.karts[i];
      if (!owner || Math.hypot(owner.x - q.x, owner.y - q.y) > 78) q.rearmMask &= ~(1 << i);
    }
    if (q.rearmKart >= 0 && !(q.rearmMask & (1 << q.rearmKart))) q.rearmKart = -1;
  }
  // respawn timers age ONCE per step (they used to age once per kart: 8x too fast)
  for (let i = race.pickups.length - 1; i >= 0; i--) { const p = race.pickups[i]; if (p.dropped && Number.isFinite(p.life)) { p.life -= dt; if (p.life <= 0) race.pickups.splice(i, 1); } } // 742: dropped groceries lived forever as farmable weight piles
  for (const p of race.pickups) if (p.taken) { p.respawn -= dt; if (p.respawn <= 0) { p.taken = 0;
    // 713: camping a taken grocery's respawn farmed it like a box camp:
    // anyone already inside collect radius must leave and come back
    for (const k of race.karts) if (!k.finished && Math.abs(k.speed) < 80 && Math.hypot(k.x - p.x, k.y - p.y) <= 78) // 827: respawn rearm armed 400px/s passers-by (collect denied whole pass) yet a camper at 47px was legal; arm slow campers out to the 78px clear radius only
      p.rearmMask = (p.rearmMask || 0) | (1 << k.idx); } }
  for (const b of race.boxes) if (b.taken) { b.respawn -= dt; if (b.respawn <= 0) { b.taken = 0;
    // 712: boxRearm only armed the taker/cooldown entrant: a third kart
    // parked on the taken box collected the respawn without moving
    for (const k of race.karts) if (!k.finished && !k.item && Math.abs(k.speed) < 80 && Math.hypot(k.x - b.x, k.y - b.y) <= 78) // 827: same speed gate/radius for boxes
      armBoxRearm(race, k); } }
  // Interaction timers tick for the whole field before claims and item
  // checks, never inside the sequential kart loop: a grace/shield
  // expiring this step used to block a freezer from a lower-index kart
  // (target not yet ticked) but not from a higher-index one (target
  // already ticked), and a box cooldown expiring this step lost its
  // spawn claim to a farther rival. Shield still pauses while spinning
  // (snapshot at step start, as before).
  for (const k of race.karts) {
    k._chillFresh = false; // last step's freezer hit starts biting now, for every index order alike
    k._shieldStart = k.shield > 0; k._graceStart = k.grace > 0; // protection active at step start covers the step, like boost/chill's last partial step: a 0.01s shield/grace used to expire before the hit it should have blocked
    k.dropCd = Math.max(0, k.dropCd - dt); // timers land on 0, never negative
    const boxWasCooling = k.boxCd > 0; // expiry this step must not un-arm a kart parked on a box
    k.boxCd = Math.max(0, k.boxCd - dt);
    k.contactCd = Math.max(0, k.contactCd - dt);
    k.grace = Math.max(0, (k.grace || 0) - dt); // hit grace: no chain-spin / double-hit with no reaction frame
    if (k.spin <= 0 && k.shield > 0) { k.shield = Math.max(0, k.shield - dt);
      // 997: shield expiring while parked on a box refilled free same step
      // (883 block never armed rearm): expiry inside box radius arms it
      if (k.shield <= 0 && !k.item && Math.abs(k.speed) < 80) armBoxRearm(race, k); } // spin burns no shield timer; boost/chill tick in the kart loop so their last partial step still moves the kart
    if (k.boxRearm) {
      const anchors = (k.boxRearmAt && k.boxRearmAt.length) ? k.boxRearmAt : race.boxes;
      if (!anchors.some(b => Math.hypot(k.x - b.x, k.y - b.y) <= 78)) {
        k.boxRearm = false; k.boxRearmAt = []; // left the arming boxes' radii: boxes rearm
      }
    }
    // using an item elsewhere then parking on a box during the 0.9s
    // cooldown farmed the refill without ever leaving: entering a box
    // radius while cooling down arms the same leave-to-rearm rule
    if (boxWasCooling && !k.boxRearm && Math.abs(k.speed) < 80) armBoxRearm(race, k); // 827: cooldown arm also hit fast legal box-to-box runs; parked refill on the expiry step is still farming
  }

  // Same-step fairness: karts settle sequentially, so idx order used to
  // decide who grabbed a grocery/box (nearest kart lost) and whether a
  // shield beat a freezer. Claim each spawn for its nearest eligible
  // kart at step start, and raise intended shields before anyone fires.
  const stuckLimit = k => { // 838: missed checkout bank (spin/slow crossing) left AI a leg past the plane aiming backwards for ~7s; past-plane no-progress resets at 3s
    if (k.wp % n === 0) { const cp = track.pts[0];
      // plane extension misreads leg-0 positions as before the line: use
      // nearest-segment instead (on leg 0, well past the gantry)
      if (trackDist(track, k.x, k.y).seg === 0 && Math.hypot(k.x - cp.x, k.y - cp.y) > 120) return 3; }
    return Math.abs(k.speed) < 80 ? 5 : 8; }; // 824 fast orbit grace
  const pastCheckout = q => { const cp = track.pts[0], pa = track.pts[n - 1];
    return (q.x - cp.x) * (cp.x - pa.x) + (q.y - cp.y) * (cp.y - pa.y) >= 0; }; // plane, not seg tag: a final-leg-tagged grocery past the line completed the list before checkout
  // 841: a claim owner that will stuck/manual-reset this step collects
  // nothing, but claimBlocked only saw resets that already happened, so
  // whether an entrant got the grocery depended on the owner's idx.
  for (const k of race.karts) k._willResetStep = !k.finished && k.spin <= dt &&
    ((isHuman(k) && !!(humanIn(k)||{}).reset && k.resetCd <= 0) ||
     (!isHuman(k) && race._elapsed > 6 &&
      race._elapsed - k.lastProgressT > stuckLimit(k) &&
      progressOf(race, k) <= k.bestProgress + 0.3)); // progress refresh in the main loop would cancel the reset: predicting it anyway released every claim in staged races
  const claims = new Map();
  {
    const kartSeg = race.karts.map(k => racingSeg(race, k)); // nearest aisle would claim later-leg spawns through the shelves
    const claimCands = [];
    const claimFor = (q, radius, eligible, kind) => {
      race.karts.forEach((k, i) => {
        if (k.finished || k.spin > dt || (q.rearmMask & (1 << k.idx))) return; // a spin expiring this step collects after it ends: it must claim like it collects
        if (eligible && !eligible(k)) return; // a kart that would refuse the spawn must not claim-block a kart that would take it
        if (Math.min(segForward(race, kartSeg[i], q.seg ?? kartSeg[i]),
                     segForward(race, q.seg ?? kartSeg[i], kartSeg[i])) > 1) return;
        const d = Math.hypot(k.x - q.x, k.y - q.y);
        const rad = typeof radius === 'function' ? radius(k) : radius;
        if (d < rad) claimCands.push({ q, kind, kart: k.idx, d });
      });
    };
    for (const q of race.pickups) if (!q.taken) claimFor(q, k => groceryRadius(race, k, q.gid, input), k => {
      if (k.wp % n === 0 && k.lap >= race.laps && (q.seg === 0 || pastCheckout(q))) return false; // cannot collect past the line: must not claim-block a rival who can
      const g = GROCERIES[q.gid], needIt = race.list.includes(q.gid) && !k.got.has(q.gid);
      if (!isHuman(k) && aiRefusesGrocery(race, k, q.gid)) return false; // mirror pickup loop
      if (k.kg + g.kg <= CART_CAP_KG + 1e-9) return true;
      if (!needIt) return false; // full cart refuses decoys: do not claim-block the kart behind
      const counts = {};
      for (const cid of k.cart) counts[cid] = (counts[cid] || 0) + 1;
      const dumpable = k.cart.reduce((a, cid) =>
        a + (race.list.includes(cid) && counts[cid] === 1 ? 0 : GROCERIES[cid].kg), 0);
      return k.kg - dumpable + g.kg <= CART_CAP_KG + 1e-9; // swap-in must actually be able to make room
    }, 'grocery');
    for (const q of race.boxes) if (!q.taken)
      claimFor(q, 44, k => !k.item && !(k.shield > 0) && k.boxCd <= 0 && !k.boxRearm, 'box'); // 883: raised shield + held item was permanent double insurance for leaders // holding/refilling kart must not claim-block an empty kart
    // one claim per kart per kind, maximum matching by distance: plain
    // greedy let the nearest kart take the only spawn its neighbour could
    // reach while its own second spawn went unclaimed (one collect
    // instead of two). Augmenting paths keep the matching maximal while
    // each kart still prefers its nearest spawn.
    claimCands.sort((a, b) => a.d - b.d);
    for (const kind of ['grocery', 'box']) {
      const adj = new Map(); // kart -> candidate spawns, nearest first
      for (const c of claimCands) if (c.kind === kind) {
        if (!adj.has(c.kart)) adj.set(c.kart, []);
        adj.get(c.kart).push(c);
      }
      const matchQ = new Map(), matchK = new Map();
      const augment = (kart, seen) => {
        for (const c of adj.get(kart) || []) {
          if (seen.has(c.q)) continue;
          seen.add(c.q);
          if (!matchQ.has(c.q) || augment(matchQ.get(c.q), seen)) {
            matchQ.set(c.q, kart); matchK.set(kart, c.q); return true;
          }
        }
        return false;
      };
      // karts whose nearest spawn is closest claim first; a kart with a
      // free candidate takes it before displacing anyone (plain augment
      // let a farther kart steal the nearest kart's spawn while its own
      // equal-distance alternative sat free)
      for (const kart of [...adj.keys()].sort((a, b) => adj.get(a)[0].d - adj.get(b)[0].d)) {
        const free = (adj.get(kart) || []).find(c => !matchQ.has(c.q));
        if (free) { matchQ.set(free.q, kart); matchK.set(kart, free.q); }
        else augment(kart, new Set());
      }
      for (const [q, kart] of matchQ) claims.set(q, kart);
    }
    for (const k of race.karts) {
      k._shieldPre = false;
      const resetThisStep = isHuman(k) && !!(humanIn(k)||{}).reset && k.resetCd <= 0 && k.spin <= dt && !k.finished; // spin expiring this step still teleports: spin<=0 let the shield pre-raise first (676)
      const stuckThisStep = !isHuman(k) && !k.finished && k.spin <= dt &&
        race._elapsed > 6 && race._elapsed - k.lastProgressT > stuckLimit(k); // 838/824 sync with main stuck reset // AI stuck-reset teleport likewise (676)
      const wantsShield = k.item === 'shield' && !k.finished && k.spin <= dt && !resetThisStep && !stuckThisStep && // reset landing must not pre-raise either: every other item is kept on the teleport step (665)
        (isHuman(k)
          ? !!(humanIn(k)||{}).item && k.shield <= 6 // wasteful refresh still explains itself in the loop
          : k.shield <= 0 && !(k.grace > 0.3) && aiShieldThreat(race, k)); // 1062 pre-raise waits too // 706: pre-raise bypassed 690's grace delay: a second shield re-raised the step after a save, permanent double shield
      if (wantsShield) {
        k.item = null; k.shield = Math.max(k.shield, 8); k.boxCd = 4; k._shieldPre = true; // 805: assignment sat inside the 795 comment: normal shield press also fired a false empty-press warning and burned useWarnAt // 795 box chain cd
        armBoxRearm(race, k); // taken boxes count: their respawn must not refill a parked kart
        race.events.push({ type: 'use-item', kart: k.idx, item: 'shield', hits: 0, targets: 0, blocked: 0 }); // same shape as main use-item path
      }
    }
  }
  const collectedThisStep = new Set(), boxedThisStep = new Set();
  // swept segment-circle distance: endpoint checks tunnelled past a
  // slick/grocery/box at speed (860px/s, dt=1/30: both endpoints
  // outside a 40px slick the path crossed; a larger dt substepped and
  // paradoxically caught it). prevX/prevY are set at each kart's turn.
  const sweptDist = (k, q) => {
    const x1 = k._prevX ?? k.x, y1 = k._prevY ?? k.y;
    const dx = k.x - x1, dy = k.y - y1, m2 = dx * dx + dy * dy;
    const t = m2 > 0 ? clamp(((q.x - x1) * dx + (q.y - y1) * dy) / m2, 0, 1) : 0;
    return Math.hypot(q.x - (x1 + dx * t), q.y - (y1 + dy * t));
  };
  // Finish-crossing fraction inside the step: entering the 60px checkout
  // radius, or crossing the checkout plane on a wide line that never
  // enters the radius (segment-entry advance). Wide finishers used to
  // all stamp step-end time, so same-step order fell back to kart index.
  const finishFrac = (x1, y1, x2, y2) => {
    const cp = track.pts[0], mx = x2 - x1, my = y2 - y1, m2 = mx * mx + my * my;
    if (!(m2 > 0)) return 1;
    const fx = x1 - cp.x, fy = y1 - cp.y;
    const cq = fx * fx + fy * fy - 3600;
    const cands = []; // 826: radius-entry fraction let a centre-line kart 55px before the plane beat a wide kart that crossed first; checkout is a line, only the plane fraction ranks
    const pa = track.pts[track.pts.length - 1];
    const dl = Math.hypot(cp.x - pa.x, cp.y - pa.y) || 1;
    const dirX = (cp.x - pa.x) / dl, dirY = (cp.y - pa.y) / dl;
    const along1 = fx * dirX + fy * dirY, along2 = (x2 - cp.x) * dirX + (y2 - cp.y) * dirY;
    if (along1 < 0 && along2 >= 0) cands.push(clamp(-along1 / (along2 - along1), 0, 1));
    if (cands.length) return Math.min(...cands);
    return cq <= 0 ? clamp(((cp.x - x1) * mx + (cp.y - y1) * my) / m2, 0, 1) : 1;
  };
  // A claim dies with its kart's ability to collect: if the nearest
  // kart finished/spun, or already collected its one grocery / took a
  // box this step, the spawn is free again instead of claim-blocked
  // for everyone until next step (two overlapping spawns: the nearest
  // kart took one and the kart behind got neither).
  const claimBlocked = (q, kind) => {
    if (!claims.has(q)) return false;
    const owner = race.karts[claims.get(q)];
    if (!owner || owner.finished || owner.spin > dt || owner._resetThisStep || owner._willResetStep) return false; // 841
    // owner will finish this step and never collect (627): a list-complete
    // owner on the final leg inside checkout reach releases its claim, or
    // a lower-index entrant is forced into an extra lap by idx order alone
    if (kind === 'grocery' && owner.wp % n === 0 && owner.lap >= race.laps &&
        listComplete(race, owner) &&
        Math.hypot(owner.x - track.pts[0].x, owner.y - track.pts[0].y) < 60 + Math.hypot(owner.vx, owner.vy) * dt) return false; // reset teleport collects nothing: its claim must release to an entrant this step // a spin expiring this step still collects after it ends: its claim must not be stolen by a lower-index entrant before its turn
    // owner drove/was pushed/reset out of the radius this step: it
    // cannot collect, so its claim must not block an entrant in radius
    if (Math.hypot(owner.x - q.x, owner.y - q.y) >= (kind === 'box' ? 44 : groceryRadius(race, owner, q.gid, input))) return false; // 940
    if (kind === 'grocery' && collectedThisStep.has(owner.idx)) return false;
    if (kind === 'box' && (boxedThisStep.has(owner.idx) || owner.item)) return false;
    return true;
  };
  // Rank/range checks mid-step must read current positions for the whole
  // field: earlier-index karts have moved, later-index karts have not,
  // and their progress fields are a step stale in opposite directions.
  const refreshProgress = () => {
    for (const o of race.karts)
      o.progress = o.finished ? 10000 - o.finishTime : progressOf(race, o);
  };
  const rankNowFor = k => {
    refreshProgress();
    const key=o=>o.lap>race.laps?effProgress(race,o):(o.progress||0); // 1017: extra-lap kart is P8 by standings but drew P1 leader table (77% shield/peel); pre-crossing stays physical (748 anti-farm)
    return race.karts.filter(o=>!o.finished).sort((x, y) => key(y)-key(x)).indexOf(k) + 1; // 965: finished karts inflated rank, leader drew trailer odds // 748: item odds by physical rank
  };
  for (const k of race.karts) {
    const prevX = k.x, prevY = k.y; k._prevX = prevX; k._prevY = prevY; // step-start position: photo-finish interpolation + swept interaction checks
    if (k.finished) { k.progress = 10000 - k.finishTime;
      const decay = Math.pow(0.98, dt * 60); // frame-rate independent coast
      k.vx *= decay; k.vy *= decay; k.x += k.vx * dt; k.y += k.vy * dt;
      const ftd = legDist(race, k, k.x, k.y), fWall = track.width / 2 + 40 /* 691: +70 let Bakery Bends karts reach the parallel aisle centre (168px); +40 matches the spawn band */; // own legs: nearest-aisle clamp let a coasting finisher cross the shelves onto a parallel leg
      if (ftd.d > fWall) { const ux = (k.x - ftd.x) / ftd.d, uy = (k.y - ftd.y) / ftd.d;
        k.x = ftd.x + ux * fWall; k.y = ftd.y + uy * fWall;
        const outward = k.vx * ux + k.vy * uy; // coast must not keep pushing through the shelves
        if (outward > 0) { k.vx -= ux * outward; k.vy -= uy * outward; } }
      k.speed = k.vx * Math.cos(k.angle) + k.vy * Math.sin(k.angle);
      continue; }
    const eff = weightEffects(k.kg);
    const hadItem = !!k.item; // pressing item empty-handed must not fire a box picked up this same step
    k.off = legDist(race, k, k.x, k.y).d > track.width / 2; // own legs only: the parallel aisle centreline is not on-track for this kart
    let steer = 0, throttle = 0, brake = 0, driftKey = false, useItem = false, dropKey = false, reversing = false;
    // cooldown/grace/boost/chill/shield timers already ticked for the
    // whole field before claims (see timer phase above)

    if (isHuman(k)) {
      const hin = humanIn(k);
      steer = Number.isFinite(hin.steer) ? clamp(hin.steer, -1, 1)
        : (hin.left ? -1 : 0) + (hin.right ? 1 : 0);
      // 1048 analog pad triggers: numeric up/down is 0..1 travel, boolean stays 1/0
      throttle = typeof hin.up === 'number' ? (Number.isFinite(hin.up) ? clamp(hin.up, 0, 1) : 0) : hin.up ? 1 : 0;
      brake = typeof hin.down === 'number' ? (Number.isFinite(hin.down) ? clamp(hin.down, 0, 1) : 0) : hin.down ? 1 : 0;
      driftKey = !!hin.drift; useItem = !!hin.item; dropKey = !!hin.drop;
      k.itemHeldT = k.item ? (Number.isFinite(k.itemHeldT) ? k.itemHeldT : 0) + dt : 0; // 749: player items never expired (AI 14s): lap-1 freezer held to checkout
      // 828: holding SPACE suppressed expiry while wasteful/spinning, banking
      // the item to the optimal refresh moment; expire unless usable NOW
      const usableNow = useItem && k.spin <= 0 && !((k.item === 'shield' && k.shield > 6) || (k.item === 'coupon' && k.boost > 1.65));
      if (k.item && k.itemHeldT > 14 && !usableNow) { race.events.push({ type: 'item-expired', kart: k.idx, item: k.item }); k.item = null; k.itemHeldT = 0; k.boxCd = Math.max(k.boxCd || 0, 2.2); armBoxRearm(race, k); }
      reversing = brake > 0 && k.speed <= 30 && k.speed > -80; // backing out slowly is fine; reversing at speed IS wrong-way
    } else {
      // AI / autopilot: aim at a point ahead on the racing line, hunt missing groceries
      let target = null;
      const miss = missing(race, k);
      if (miss.length) {
        const huntAng = 0.75, huntDist = 460; // wider urgent cone measured worse (extra laps 11->14/120): swerving at lateral items cost more than it caught
        let bd = 1e18;
        for (const p of race.pickups) {
          if (p.taken || !miss.includes(p.gid)) continue;
          if ((p.rearmMask & (1 << k.idx))) continue; // own dropped copy cannot be recollected until it leaves the radius: hunting it swerves at an uncollectable grocery
          if (claims.get(p) !== k.idx && claimBlocked(p, 'grocery')) continue; // a nearer rival owns this spawn this step: do not swerve for it
          // only hunt groceries on the leg being raced (or the next one):
          // a list item on a parallel aisle is through the shelves. The
          // previous leg still counts when it is physically ahead: an
          // early proximity bank moves wp past a grocery not yet reached
          if (p.seg !== undefined) { const fwdSeg = ((p.seg - (k.wp - 1)) % n + n) % n;
            if (fwdSeg > 1 && fwdSeg !== n - 1) continue;
            if (fwdSeg === n - 1) { // previous leg: only if still ahead ALONG that leg; the angle cone alone sent AI reversing a whole leg for groceries already passed, then stuck-reset kept them
              const la = track.pts[p.seg], lb = track.pts[(p.seg + 1) % n];
              const ldx = lb.x - la.x, ldy = lb.y - la.y, l2 = ldx * ldx + ldy * ldy || 1;
              const pT = ((p.x - la.x) * ldx + (p.y - la.y) * ldy) / l2;
              const kT = ((k.x - la.x) * ldx + (k.y - la.y) * ldy) / l2;
              if (!(pT > kT + 0.02 && kT < 1)) continue; } }
          const d = (p.x - k.x) ** 2 + (p.y - k.y) ** 2;
          const ahead = Math.abs(angDiff(Math.atan2(p.y - k.y, p.x - k.x), k.angle)) < huntAng;
          if (ahead && d < bd && d < huntDist * huntDist) { bd = d; target = p; }
        }
      }
      if (!target) {
        const wob = Math.sin(race.time * 0.35 + k.aiErr) * 26;
        // 824: aiming wp+0.32 cut inside the 60px checkout radius and AI
        // orbited the gantry ~10s (65 stalls>5s in 48 races, 18 at checkout):
        // aim at the checkout point itself until banked, then resume +0.32
        target = k.wp % n === 0 ? pointAt(track, k.wp, (k.aiLat + wob) * 0.25)
          : k.off ? pointAt(track, k.wp + 0.12, 0) /*1064 off-aisle: aim back to centre first*/ : pointAt(track, k.wp + 0.32, k.aiLat + wob);
      }
      const want = Math.atan2(target.y - k.y, target.x - k.x);
      const diff = angDiff(want, k.angle);
      steer = clamp(diff * 2.4, -1, 1);
      // 969: AI had ZERO slick perception: on-path slicks spun it 12/12
      // at every range, spins/spawn 0.78. Finite lookahead, nearest
      // armed slick only, steer-blend away. Close drops still hit,
      // a second staggered slick still hits, heavy carts react slower.
      // 970: shield/grace karts hold their line (no free swerve), own
      // un-cleared slicks and parallel-aisle slicks are ignored.
      if (k.spin <= 0 && !(k.reverseT > 0) && !(k.shield > 0) && !(k.grace > 0) && race.slicks.length) {
        const look = (80 + Math.abs(k.speed) * 0.7) * (playerClass(k) ? 0.9 : 0.8 + k.skill * 0.25);
        const fx = Math.cos(k.angle), fy = Math.sin(k.angle);
        let threat = null, tFwd = 0, tLat = 0;
        for (const q of race.slicks) {
          if (!(q.life > 0) || !(q.age > 0.05)) continue;
          if (q.owner === k.idx && !q.ownerClear) continue;
          if (Math.min(segForward(race, racingSeg(race, k), q.seg ?? racingSeg(race, k)),
                       segForward(race, q.seg ?? racingSeg(race, k), racingSeg(race, k))) > 1) continue;
          const dx = q.x - k.x, dy = q.y - k.y;
          const fwd = dx * fx + dy * fy, lat = -dx * fy + dy * fx;
          if (fwd > 25 && fwd < look && Math.abs(lat) < 85 && (!threat || fwd < tFwd)) { threat = q; tFwd = fwd; tLat = lat; }
        }
        if (threat) {
          const away = tLat > 0 ? -1 : 1;
          let w = clamp(0.9 * (0.55 + 0.45 * (85 - Math.abs(tLat)) / 85) *
            clamp(1.35 - tFwd / look, 0.7, 1), 0, 0.88);
          const ld = legDist(race, k, k.x, k.y);
          const signedLat = (k.x - ld.x) * -Math.sin(k.angle) + (k.y - ld.y) * Math.cos(k.angle);
          if (Math.sign(signedLat) === away && Math.abs(signedLat) > track.width / 2 - 34) w *= 0.35; // already at that shelf edge: do not swerve into it
          steer = clamp(steer * (1 - w) + away * w, -1, 1);
        }
      }
      // 1018: AI had zero kart perception: rammed stopped/spinning/slow
      // karts and pushed them 350px+. Steer-blend around nearest kart
      // ahead (same lookahead family as 969 slicks) + follow speed cap.
      let followCap=Infinity;
      if (k.spin <= 0 && !(k.reverseT > 0)) {
        const look2 = 90 + Math.abs(k.speed) * 0.55;
        const fx2 = Math.cos(k.angle), fy2 = Math.sin(k.angle);
        let near=null,nFwd=0,nLat=0;
        for (const o of race.karts) {
          if (o===k||o.finished) continue;
          const dx=o.x-k.x, dy=o.y-k.y;
          const fwd=dx*fx2+dy*fy2, lat=-dx*fy2+dy*fx2;
          if (fwd>20&&fwd<look2&&Math.abs(lat)<72&&(!near||fwd<nFwd)){near=o;nFwd=fwd;nLat=lat;}
        }
        if (near) {
          const away=nLat>0?-1:1;
          const w=clamp(0.75*(1-nFwd/look2)+0.15,0,0.8);
          steer=clamp(steer*(1-w)+away*w,-1,1);
          if (nFwd<125&&Math.abs(nLat)<48) followCap=Math.max(0,near.speed)+35;
        }
      }
      // heavy carts steer worse: AI must brake earlier for corners or it
      // orbits the shelves at 34kg (found by the seed42/track2 suite)
      let cornerCap = 460 + Math.max(0, k.kg - 22) * 3 - Math.min(Math.abs(diff), 1.5) * 215 * (2.9 / eff.steer); // 779: AI desired capped at 460 made >22kg pure penalty (top speed 502 unreachable); straight cap now follows weight, corner term still brakes
      // pre-brake for the turn AT the next checkpoint, scaled by how
      // badly this cart steers: heavy carts arriving at 460 orbit shelves
      {
        const segAng = i => { const A = track.pts[((i % n) + n) % n], B = track.pts[(((i + 1) % n) + n) % n];
          return Math.atan2(B.y - A.y, B.x - A.x); };
        const turn = Math.abs(angDiff(segAng(k.wp), segAng(k.wp - 1)));
        const wpPt = track.pts[k.wp % n];
        const distWp = Math.hypot(k.x - wpPt.x, k.y - wpPt.y);
        if (distWp < 300) cornerCap = Math.min(cornerCap, 470 - turn * 200 * (2.9 / eff.steer));
      }
      const desired = Math.min(followCap, Math.max(150, cornerCap)) * (playerClass(k) ? 1 : k.skill)
        * (k.boost > 0 ? 1.38 : 1) * (k.chill > 0 && !k._chillFresh ? 0.72 : 1) * (k.off ? 0.78 : 1); // 1064: AI spent 23% of steps off-aisle at full desired, grinding shelves // boosted AI must not brake its own coupon away
      throttle = k.speed < desired ? 1 : 0;
      brake = k.speed > desired + 45 ? 0.85 : 0;
      if (Math.abs(diff) > 2.2) { throttle = 0; brake = k.speed > 40 ? 0.85 : 0; if (k.speed <= 40 && k.spin <= 0) k.reverseT = Math.max(k.reverseT, 0.5); } // 797: spin ends facing random; throttle 0.3 drove AI wrong-way 7.9x/race at up to 232px/s. Brake, then reverse-turn
      else if (Math.abs(diff) > 1.8) { throttle = 0.3; brake = k.speed > 120 ? 0.8 : 0; }
      // anti-stuck: nose against a shelf or another cart -> reverse out.
      // A spin is not "stuck": it must not queue a reverse for the moment
      // the spin ends, and reverse time does not tick away during a spin.
      if (k.spin > 0) k.stuck = 0;
      else if (Math.abs(k.speed) < 28 && race.time > 2) k.stuck += dt; else k.stuck = 0;
      if (k.stuck > 1.0) { k.reverseT = 0.85; k.stuck = 0; }
      if (k.reverseT > 0 && k.spin <= 0) { k.reverseT = Math.max(0, k.reverseT - dt); throttle = 0; brake = 1; steer = steer >= 0 ? -1 : 1; reversing = true; } // timers land on 0, never negative
      // 971: no-hysteresis driftKey flickered at |diff|=0.34, slicing
      // charge into 0.077s fragments: AI payout was 0.026/kart-race.
      // Enter at 0.34/185, hold to 0.12/150 so a corner is one drift.
      k._aiDrift = k._aiDrift ? (Math.abs(diff) > 0.12 && k.speed > 150)
        : (Math.abs(diff) > 0.34 && k.speed > 185);
      driftKey = !!k._aiDrift; // 895: 0.42/210 fired drift-boost only 0.14-0.3x per kart-race, near-dead for AI // 801: drift-boost 0.13x/race field-wide: corner cap brakes AI under 240 before diff builds // AI actually drifts corners (656): 0.85/260 fired drift-boost 0 times in 96 races
      // AI uses DROP too: a 30kg+ cart facing a hard turn dumps its
      // heaviest decoy for steering instead of orbiting the shelves.
      // Final/extra lap with items missing, shed decoys earlier: steering
      // to the last grocery matters more than top speed that lap.
      dropKey = k.spin <= dt && (k.lap >= race.laps && miss.length // spin expiring this step: AI dumps like the player's drop press does after the spin tick
        ? k.kg >= 20 && Math.abs(diff) > 0.5
        : k.kg >= loadCaps(k)[1] - 1 && Math.abs(diff) > 0.7); // 1065: 25kg gate sat above every loadCap, DROP was dead (0.04-0.6/race) // 801: AI finishes ~22kg, 29kg drop gate fired 0.08x/race: dead system
      k.itemHeldT = k.item ? (Number.isFinite(k.itemHeldT) ? k.itemHeldT : 0) + dt : 0; // 690: 17% of AI item holds exceeded 8s (max 36s), slot locked, no new box
      if (k.item && k.itemHeldT > 14 && !aiShouldUseItem(race, k, diff)) { race.events.push({ type: 'item-expired', kart: k.idx, item: k.item }); k.item = null; k.itemHeldT = 0; k.boxCd = Math.max(k.boxCd || 0, 2.2); armBoxRearm(race, k); } // 736: expiry same-frame ate the box it stood on, bypassing cooldown/rearm/claim
      if (k.item && aiShouldUseItem(race, k, diff) && (k.item === 'shield' || k.itemHeldT > 10 || safeRand(race) < dt * 2)) useItem = true; // 708: held>10 bypassed the target gate: 13.5% of AI freezers fired at nobody; no-target items expire at 14s instead // shield is defence: a 2s average delay let the hit land first; held >10s fires anyway // 795: AI mean use-delay 2s vs player instant fed the box-throughput gap
    }

    // rubber band (mild): trailing AI a touch faster, leading AI a touch slower
    let band = 1;
    if (!playerClass(k)) { // 1066 remote human gets no rubber band either
      const player = race.karts[0];
      band = player.finished ? 1
        : clamp(1 + (((player.lap >= race.laps || k.lap >= race.laps) ? effProgress(race, player) - effProgress(race, k) : (player.progress||0) - (k.progress||0))) * 0.011, 0.96, 1.04) // 800: extra-lap physical lead inverted the band, helping the eff leader // 748: physical gap for rubber-band: final-lap incomplete effProgress farmed P8 odds + slowed leaders // capped inside the skill spread (688): +-7% anchored on the player systematically buried autopilot YOU (avg P5.03, 1/36 wins);
    }
    let top = eff.topSpeed * (playerClass(k) ? 1 : k.skill * band);
    if (k.boost > 0) { top *= 1.55; if (k.spin <= 0) k.boost = Math.max(0, k.boost - dt); } // spin must not burn your boost
    if (k.chill > 0 && !k._chillFresh) { top *= 0.55; if (k.spin <= 0) k.chill = Math.max(0, k.chill - dt); } // fresh chill: visible now, slows from next step (idx order must not grant a free slowed step)

    const fwdX = Math.cos(k.angle), fwdY = Math.sin(k.angle);
    const fwdSpeed = k.vx * fwdX + k.vy * fwdY;
    k.speed = fwdSpeed;
    const wasSpinning = k.spin > 0; // 829: spin expiring the step it slides over the plane never set _spinCross (806 bypass)

    if (k.spin > 0) {
      k.driftCharge = 0; k.drift = Math.max(0, k.drift - dt * 3); // smoke/roll must not stick through a spin
      k.spin = Math.max(0, k.spin - dt); k.angle += (7 + Math.min(4, Math.hypot(k.vx, k.vy) / 90)) * dt; k.vx *= (1 - 2.2 * dt); k.vy *= (1 - 2.2 * dt); // 894: fixed 9rad/s x 1.1s always exited -152.8deg
    } else {
      const steerAuthority = Math.max(clamp(Math.abs(fwdSpeed) / 130, 0, 1), (throttle || brake) ? 0.22 : 0) * Math.sign(fwdSpeed || (brake && !throttle ? -1 : 1)); // 738: pinned at wall speed 0 = zero steering forever, only reset escaped
      k.angle += steer * eff.steer * steerAuthority * dt * (driftKey ? 1 + 0.45 * clamp((Math.abs(fwdSpeed) - 60) / 120, 0, 1) : 1); // 735: sub-180 drift was free +45% steering, no grip cost, cancelling heavy-cart penalty in hairpins
      if (throttle && !brake) { const acc = eff.accel * (k.boost > 0 ? 1.6 : 1); // coupon raises top speed AND shoves you toward it: heavy carts otherwise never reach boost speed in 2.2s
        k.vx += fwdX * acc * throttle * dt; k.vy += fwdY * acc * throttle * dt; } // brake wins: W+S crept forward at 29px/s instead of stopping/reversing
      if (brake) {
        if (fwdSpeed > 30) { k.vx -= fwdX * eff.brake * brake * dt; k.vy -= fwdY * eff.brake * brake * dt; }
        else { k.vx -= fwdX * 150 * brake * dt; k.vy -= fwdY * 150 * brake * dt; } // reverse
      }
      // grip: kill lateral velocity (less when drifting or heavy)
      const latX = -fwdY, latY = fwdX;
      const latSpeed = k.vx * latX + k.vy * latY;
      const driftRamp = driftKey ? clamp((Math.abs(fwdSpeed) - 60) / 120, 0, 1) : 0; // 942: grip cost ramps with steering bonus, no free 170px/s sweet spot
      const grip = eff.grip * (1 - 0.68 * driftRamp);
      const kill = clamp(grip * dt, 0, 1);
      k.vx -= latX * latSpeed * kill; k.vy -= latY * latSpeed * kill;
      const drifting = driftKey && Math.abs(latSpeed) > 60 && Math.abs(fwdSpeed) > 180;
      if (k._driftCd > 0) k._driftCd = Math.max(0, k._driftCd - dt); // 972: payout cooldown ticks here, staged values cannot bank forever
      if (drifting) { // 973: drifting scrubs forward speed (0.45/s): hold-drift was +5% free for light carts, -13% heavy
        const scrub = Math.min(Math.abs(fwdSpeed), Math.abs(fwdSpeed) * 0.45 * dt) * Math.sign(fwdSpeed);
        k.vx -= fwdX * scrub; k.vy -= fwdY * scrub;
        if (!(k._driftCd > 0)) { if (!(k.driftCharge > 0)) k._driftStartAng = k.angle; k.driftCharge += dt; } } // 972: no re-charge during cooldown: 0.4s-on/0.1s-off toggle farmed +16% // net-heading gate (687): straight-line wiggle + tap-drift farmed permanent boost (+15% progress probe)
      else if (driftKey && k.driftCharge > 0) {
        // Payout is for RELEASING a held drift (README contract): car
        // straightening while SHIFT is still held used to pay out
        // instantly, and braking while holding paid too. Charge decays
        // instead, so re-entering the drift quickly keeps some of it
        // but holding through a straight cannot bank it forever.
        k.driftCharge = Math.max(0, k.driftCharge - dt * 2.5);
      }
      else if (k.driftCharge > 0) {
        if (k.driftCharge >= 0.35 && fwdSpeed > 120 && Math.abs(angDiff(k.angle, k._driftStartAng ?? k.angle)) >= 0.3) { // 937 drift spam; payout needs a real corner turned, not oscillation // 0.2s (634/656): at 0.65/0.35 drift-boost fired 0 times in 96 autopilot races, a dead system the README sold; still only if moving
          const payout = Math.min(0.35 + k.driftCharge * 0.3, 0.9);
          k._driftCd = 2.5; // 972: chain-refresh needs a real gap between payouts
          if (payout > k.boost) {
            k.boost = payout;
            race.events.push({ type: 'drift-boost', kart: k.idx, charge: k.driftCharge });
          } else if (k.boost > 0) { // 974: coupon used to swallow 15/27 qualified charges whole; extend instead, capped
            k.boost = Math.min(2.2, k.boost + payout * 0.5);
            race.events.push({ type: 'drift-boost', kart: k.idx, charge: k.driftCharge });
          }
        }
        k.driftCharge = 0;
      }
      k.drift = drifting ? 1 : Math.max(0, k.drift - dt * 3);
      if (drifting) k.driftTime += dt; // decay tail is not drift time (achievement inflation)
      // drag toward top speed
      const sp = Math.hypot(k.vx, k.vy);
      const offD = k.off ? Math.max(0, legDist(race, k, k.x, k.y).d - track.width / 2) : 0; const offCap = k.off ? top * (0.42 + 0.58 * Math.max(0, 1 - offD / 40)) : top; // 898: crossing aisle edge instantly cut 58% of top speed, no gradient at the pickup band
      if (sp > offCap) { const s = 1 - clamp((sp - offCap) / sp, 0, 1) * clamp(2.4 * dt, 0, 1); k.vx *= s; k.vy *= s; }
      // topSpeed must be the steady state, not a suggestion: throttle
      // accel vs the soft drag above balanced ~115px/s over top (empty
      // cart cruised 415 not 300, chilled 287 not 165, offtrack 250 not
      // 126), compressing the weight tradeoff that is the whole game.
      // Under throttle the forward component caps at top; collision
      // momentum without throttle still decays through the soft drag.
      { // 747: releasing throttle coasted over the cap (boost-expiry/chill/offtrack): top is top, coasting included
        const fwdNow = k.vx * fwdX + k.vy * fwdY;
        // 964: boost expiry/chill onset was a one-frame speed cliff
        // (464->299); excess decays over ~0.5s, top still the steady state
        if (fwdNow > offCap) { const cut = Math.min(fwdNow - offCap, 340 * dt); k.vx -= fwdX * cut; k.vy -= fwdY * cut; }
      }
      k.vx *= (1 - 0.12 * dt); k.vy *= (1 - 0.12 * dt);
      // reverse is capped: holding brake must not reach forward top speed backwards
      const rev = k.vx * fwdX + k.vy * fwdY;
      if (rev < -130) { k.vx -= fwdX * (rev + 130); k.vy -= fwdY * (rev + 130); }
    }
    k.x += k.vx * dt; k.y += k.vy * dt;

    // offtrack (spilled-aisle carpet) + soft wall far from centreline
    let td = trackDist(track, k.x, k.y);
    k.resetCd = Math.max(0, k.resetCd - dt);
    if (isHuman(k) && !!(humanIn(k)||{}).reset && (k.resetCd > 0 || k.spin > 0))
      if (race._elapsed - (k.resetWarnAt || -99) > 4) { k.resetWarnAt = race._elapsed; // warning throttles read the uncapped clock: race.time freezes at 3600
        race.events.push({ type: 'reset-blocked', kart: k.idx, spin: k.spin > 0 }); } // silent refusal read as a broken key; held key must not spam 60/s
    if (isHuman(k) && !!(humanIn(k)||{}).reset && k.resetCd <= 0 && !k.finished && k.spin <= 0) { // reset must not cancel a spin penalty
      const rp = resetPoint(race, k);
      k.x = rp.x; k.y = rp.y; k.angle = rp.ang;
      const keepSpeed = clamp(k.vx * Math.cos(rp.ang) + k.vy * Math.sin(rp.ang), 0, 40); // 694: reset is an escape, not a cornering tool for heavy carts
      k.vx = Math.cos(rp.ang) * keepSpeed; k.vy = Math.sin(rp.ang) * keepSpeed; // reset is an escape, not a free 100px/s launch at GO
      k.driftCharge = 0; k.resetCd = 8; k.off = false; k._resetThisStep = true; // 694: 8s cooldown, reset is not a cornering tool // teleport is not travel: no grocery/box/slick collection on the reset step
      k._prevX = k.x; k._prevY = k.y; // teleport is not travel: swept checks must not collect/spin along the jump
      armResetLanding(race, k); td = trackDist(track, k.x, k.y); // stale td banked checkpoints from the old aisle
      race.events.push({ type: 'reset', kart: k.idx, manual: true });
    }
    // R26 wrong-way: heading against the aisle direction at speed
    {
      const a2 = track.pts[((k.wp - 1) % n + n) % n], b2 = track.pts[k.wp % n]; // racing segment, not nearest parallel aisle
      const segAng = Math.atan2(b2.y - a2.y, b2.x - a2.x);
      const velAlong = k.vx * Math.cos(segAng) + k.vy * Math.sin(segAng);
      k._reversing = reversing; // post-collision recompute must respect the same intentional-reverse exemption
      k.wrongWay = k.spin <= 0 && velAlong < -80 && !reversing; // spin slide / intentional reverse is not wrong-way driving
      k._wrongT = k.wrongWay ? (k._wrongT || 0) + dt : 0; // 867: collision flicker fired wrong-way banner ~5x/race for 0.11s
      if (k.wrongWay && k._wrongT > 0.25 && !k.wrongWarned) { k.wrongWarned = true; race.events.push({ type: 'wrong-way', kart: k.idx }); }
      if (!k.wrongWay) k.wrongWarned = false;
    }
    const wallD = track.width / 2 + 40 /* 691: +70 let Bakery Bends karts reach the parallel aisle centre (168px); +40 matches the spawn band */;
    const legTd = legDist(race, k, k.x, k.y); // shelf wall of the legs being raced: nearest-aisle walls let karts cross through shelves to a parallel return aisle
    if (legTd.d > wallD) {
      // shelf wall: clamp position, cancel outward velocity, keep sliding along it
      const ux = (k.x - legTd.x) / legTd.d, uy = (k.y - legTd.y) / legTd.d;
      k.x = legTd.x + ux * wallD; k.y = legTd.y + uy * wallD;
      const outward = k.vx * ux + k.vy * uy;
      if (outward > 0) { k.vx -= ux * outward * 1.15; k.vy -= uy * outward * 1.15; }
      td = trackDist(track, k.x, k.y); // checkpoint logic must see the clamped position
    }

    // waypoint / lap validation (sequential checkpoints; segment-based so a
    // wide corner or lane drift can never deadlock the lap counter)
    let advancedThisStep = false;
    const advanceWp = () => {
      if (advancedThisStep) return; // proximity + segment rules must not bank 2-3 checkpoints in one step
      // Crossing a checkpoint BACKWARDS banks nothing: reversing across
      // the checkout (or any checkpoint) used to count as driving to it.
      // The old -80 threshold still let a slow reverse (-50) bank a
      // checkpoint from inside its proximity radius, and even finish
      // backwards at the checkout. Stationary/slow-slide karts that
      // genuinely reached the point (spin stop, collision push) still
      // bank: only real backwards travel is refused.
      {
        const ra = track.pts[((k.wp - 1) % n + n) % n], rb = track.pts[k.wp % n];
        const rAng = Math.atan2(rb.y - ra.y, rb.x - ra.x);
        if (k.vx * Math.cos(rAng) + k.vy * Math.sin(rAng) < -20) return;
      }
      advancedThisStep = true; k._advanced = true; // post-collision pass must not bank a second checkpoint this step
      k.wp++;
      if (k.wp % n === 1 && k.wp > 1) { // crossed pts[0], the checkout line
        // crossed checkout line
        if (k.lap >= race.laps) {
          if (listComplete(race, k)) {
            k.finished = true; k._finishSeq = (race._finishSeq = (Number.isInteger(race._finishSeq) ? race._finishSeq : 0) + 1);
            // photo finish: interpolate the crossing inside this step, or
            // two karts finishing in one step rank by idx, not by who
            // crossed first (results fast-forward doubles the window)
            { const frac = finishFrac(prevX, prevY, k.x, k.y); // radius entry or wide-line plane crossing
              k.finishTime = Math.max(0.001, race.time - dt + frac * dt,
                ...race.karts.filter(o => o !== k && o.finished && !(o._finishAt >= race._elapsed)).map(o => o.finishTime)); } // at the 3600s cap interpolation lands below a previous step's finisher: monotonic vs earlier steps only, same-step photo order stays by frac (604)
            k._finishAt = race._elapsed;
            if (k.listDoneAt > k.finishTime) k.listDoneAt = k.finishTime; // pre-collect stamped step-end, finish is interpolated inside the step
            // checkout ends the chaos: no spin/boost/chill/shield visuals
            // or timers may leak into the coast and the results pose
            k.spin = 0; k.boost = 0; k.chill = 0; k.shield = 0;
            k.drift = 0; k.driftCharge = 0; k.wrongWay = false; k.off = false;
            k.item = null; k.grace = 0; k.boxCd = 0; k.dropCd = 0; k.resetCd = 0;
            k.contactCd = 0; k.reverseT = 0; k.stuck = 0; k.wrongWarned = false;
            k.boxRearm = false; k.boxRearmAt = []; // not only on next step's sanitize: results/fast-forward must never see a finisher still holding a power-up
            race.events.push({ type: 'finish', kart: k.idx, time: k.finishTime }); // event time is the interpolated crossing, not step-end
          } else if (k.warnedLap !== k.lap) {
            k.warnedLap = k.lap; k.lap++; // extra lap to finish the list
            race.events.push({ type: 'list-incomplete', kart: k.idx, missing: missing(race, k).length });
          }
        } else {
          k.lap++;
          race.events.push({ type: 'lap', kart: k.idx, lap: k.lap });
        }
      }
    };
    // A missing list grocery sitting BEFORE the checkout line, grabbed in
    // the same step the kart crosses, must count: checkpoint logic ran
    // before pickups, so crossing with the last item under the wheels
    // still demanded an extra lap. Only spawns on the final leg (before
    // the line) pre-collect; spawns past the line never do.
    if (k.wp % n === 0 && k.lap >= race.laps && k.spin <= 0 && !k._resetThisStep && !listComplete(race, k) &&
        Math.hypot(k.x - track.pts[0].x, k.y - track.pts[0].y) < track.width) {
      for (const p of [...race.pickups].sort((a, b) => sweptDist(k, a) - sweptDist(k, b))) { // nearest first (628): array order grabbed a far heavy copy and swap-dropped cargo while a light copy sat under the wheels
        if (p.taken || (p.rearmMask & (1 << k.idx)) || p.seg !== ((k.wp - 1) % n + n) % n || pastCheckout(p)) continue; // final-leg tag past the plane is past the line
        if (claims.get(p) !== k.idx && claimBlocked(p, 'grocery')) continue; // pre-collect must not steal a nearer rival's claimed grocery (idx order beat distance at the checkout)
        if (!race.list.includes(p.gid) || k.got.has(p.gid)) continue;
        if (sweptDist(k, p) >= 46) continue; // swept like the main pickup: a tangent pass before the line counted only after the extra lap
        const g = GROCERIES[p.gid];
        const dumped = makeRoomFor(race, k, g.kg); // minimum-weight swap, sole list copies protected
        if (!dumped) continue; // this copy cannot swap in, a lighter missing copy under the wheels still can: breaking demanded an extra lap with the list completable
        for (const cid of dumped) { spawnDropped(race, k, cid); race.events.push({ type: 'swap-drop', kart: k.idx, gid: cid }); }
        p.taken = 1; p.respawn = race.list.includes(p.gid) ? (race.track.pts.length <= 6 ? 2.5 : 3.5) : 6 /* 995: 6-seg tracks ran 21-28% extra laps vs ~0 on 10-seg: only 12 list copies, respawn faster */ /* 696: leader taking the last copy left trailers an empty spawn for 6s; 15% of AI ran an extra lap */; p.rearmKart = k.idx; p.rearmMask = (p.rearmMask || 0) | (1 << k.idx);
        if (p.dropped) { const di = race.pickups.indexOf(p); if (di >= 0) race.pickups.splice(di, 1); }
        k.cart.push(p.gid);
        k.kg = k.cart.reduce((a, cid) => a + GROCERIES[cid].kg, 0);
        k.got.add(p.gid);
        if (listComplete(race, k) && !k.listDoneAt) k.listDoneAt = race.time;
        collectedThisStep.add(k.idx); // one grocery per step includes the pre-collect: the main loop must not load a second one
        race.events.push({ type: 'grocery', kart: k.idx, gid: p.gid, kg: k.kg, listItem: true, swapped: dumped.slice() });
        break; // one grocery per step, same as the main pickup path
      }
    }
    const next = track.pts[k.wp % n];
    // proximity only counts from the leg being raced (or the next one):
    // on Bakery Bends a non-adjacent aisle passes within the radius, and
    // banking a checkpoint through the shelves is not driving to it
    // The CHECKOUT point is a finish line, not a proximity checkpoint:
    // banking it 185px early ended races before the gantry. Other
    // checkpoints keep the wide radius (AI hunt/target timing depends
    // on the early bank; measured: 60px everywhere raised the 60-race
    // average all-finish from 58.4s to 64.3s, worst 72s to 101s).
    // progressOf keeps the ranking continuous across the early bank.
    const proxR = k.wp % n === 0 ? 60 : track.width * 0.95;
    const legD = segDist(k.x, k.y, track.pts[((k.wp - 1) % n + n) % n], next).d; // racing leg only, not nearest/adjacent: on Bakery Bends the parallel aisle is nearer at the wide edge and td.seg refused a checkpoint the kart was abeam of; adjacent legs still refuse through-shelves banking (608)
    const legAlongV = (() => { const pa = track.pts[((k.wp - 1) % n + n) % n], dx = next.x - pa.x, dy = next.y - pa.y, L = Math.hypot(dx, dy) || 1; return (k.vx * dx + k.vy * dy) / L; })();
    { const pa0=track.pts[((k.wp-1)%n+n)%n],along0=(k.x-next.x)*(next.x-pa0.x)+(k.y-next.y)*(next.y-pa0.y); if(k.wp%n===0&&(k.spin>0||wasSpinning)&&along0>=0&&!k._spinCross){k._spinCross=true;k._spinCrossT=0; race.events.push({type:'spin-cross',kart:k.idx});} if(along0<-40*Math.hypot(next.x-pa0.x,next.y-pa0.y)){k._spinCross=false;k._spinCrossT=0;} if(k._spinCross&&k.spin<=0&&!wasSpinning){k._spinCrossAge=(k._spinCrossAge||0)+dt; if(legAlongV>20)k._spinCrossT=(k._spinCrossT||0)+dt; if(along0>=0&&(k._spinCrossT>0.8||(k._spinCrossAge>2.5&&(legAlongV>6||throttle>0)))){k._spinCross=false;k._spinCrossT=0;k._spinCrossAge=0;advanceWp();}} // 871: recovery cleared the flag but never banked: following the aisle to leg1/wall pocket softlocked the finish // 866: controlled driving past plane for 0.8s recovers (was forced reverse/full lap, AI had auto-rescue); event on every lap, not only final
    } // 829 snapshot, 806 spin crossing plane does not count; recross under control; 840 spin-cross event: silent slide-over gave no finish and no hint
    { const paP = track.pts[((k.wp - 1) % n + n) % n];
      const alongP = (k.x - next.x) * (next.x - paP.x) + (k.y - next.y) * (next.y - paP.y);
      if (!(k.wp % n === 0 && (k.spin > 0 || k._spinCross || legAlongV <= 6 || alongP < 0)) && legD <= track.width / 2 + 20 && // 826: proximity banked checkout up to 60px before the plane (750/739 spin/stationary guards kept) // aisle band, not shelf band: wall-clamp pulled a through-shelves kart to 160px and proximity banked it (608)
          Math.hypot(k.x - next.x, k.y - next.y) < proxR) advanceWp(); }
    { // segment-entry advance, gated by the checkpoint plane: nearest
      // segment flips to the next leg at the wall up to 283px before
      // the checkpoint point (218px before checkout), and banking
      // there was a systematic wall-hugging shortcut. Past the plane
      // (or inside proximity, handled above) is genuinely driven.
      const pa2 = track.pts[((k.wp - 1) % n + n) % n];
      const along = (k.x - next.x) * (next.x - pa2.x) + (k.y - next.y) * (next.y - pa2.y);
      if (!(k.wp % n === 0 && (k.spin > 0 || k._spinCross || legAlongV <= 6)) && td.d <= wallD && td.seg === k.wp % n && along >= (k.wp % n === 0 ? 0 : -40 * Math.hypot(next.x - pa2.x, next.y - pa2.y))) advanceWp(); } // 806: spin-slide past plane then stationary finished here, bypassing 739/750 // 739 segment-entry path too // checkout is a line: segment-entry must cross its plane, not bank 40px early
    k.off = legDist(race, k, k.x, k.y).d > track.width / 2; // movement/wall clamp changed the position: off must not lag a step (HUD/stats/offCap read it)
    const segFrac = progressOf(race, k) - (k.wp - 1); // may be negative just after an early bank: progress must not jump
    // continuous progress: checkpoints passed + fraction of current segment.
    // (The old lap-based formula wrapped to 0 when the front row crossed the
    // start line, inverting positions until everyone had crossed.)
    // finished order is pure finish time (an extra list lap must not
    // let a later finisher outrank an earlier one via checkpoint count)
    k.progress = k.finished ? 10000 - k.finishTime : (k.wp - 1) + segFrac;
    // kart-style reset: AI (or autopilot) making no progress for 5s is put back
    // on the centreline — a shelf pocket can never deadlock a race
    if (k.progress > k.bestProgress + 0.3) { k.bestProgress = k.progress; k.lastProgressT = race._elapsed; }
    if (!isHuman(k) && !k.finished && k.spin <= 0 && race._elapsed > 6 && race._elapsed - k.lastProgressT > stuckLimit(k)) { // 838 past-plane 3s, 824 fast orbit 8s, slow 5s // stuck reset must not cancel a spin penalty (manual reset already cannot)
      const rp = resetPoint(race, k);
      k.x = rp.x; k.y = rp.y; k.angle = rp.ang;
      k.vx = Math.cos(rp.ang) * 40; k.vy = Math.sin(rp.ang) * 40; // 881: AI stuck-reset launched at 130 while player reset keeps <=40
      k.lastProgressT = race._elapsed; k.reverseT = 0; k.stuck = 0; k.driftCharge = 0; k._spinCross = false; k._spinCrossAge = 0; // 838: reset lands before the plane, recross is now the driven crossing // teleport ends the reverse-out programme (629)
      k.off = false; k.wrongWay = false; k.wrongWarned = false; k.speed = 40; // reset lands on the centreline facing forward: off/wrongWay/progress still described the shelf pocket for a step (588)
      k.progress = progressOf(race, k); k.bestProgress = k.progress;
      k._prevX = k.x; k._prevY = k.y; k._resetThisStep = true; armResetLanding(race, k); // stuck-reset teleport likewise breaks the swept segment and collects nothing
      race.events.push({ type: 'reset', kart: k.idx });
    }

    if (k.finished) { // checkout ends the race this step: a finisher must not
      // collect a grocery, fire a freezer, drop weight or spin on a slick
      // in the same step it crossed the line (all four happened)
      k.speed = k.vx * Math.cos(k.angle) + k.vy * Math.sin(k.angle);
      continue;
    }
    // drop heaviest non-list / duplicate grocery: weight is a choice the
    // player can undo (dump the turkey, get your steering back). The sole
    // copy of a ticked list item is protected. Dropped goods land behind
    // the cart as a pickup that cannot be instantly re-collected.
    if (dropKey && (k.spin > 0 || k.dropCd > 0 || k._resetThisStep) && isHuman(k) &&
        race._elapsed - (k.dropWarnAt || -99) > 4) { k.dropWarnAt = race._elapsed; // warning throttles read the uncapped clock: race.time freezes at 3600
      race.events.push({ type: 'drop-blocked', kart: k.idx, spin: k.spin > 0 }); }
    if (dropKey && k.spin <= 0 && k.dropCd <= 0 && !k._resetThisStep) { // teleport is not travel: no drop from the landing spot the same step // player key or AI corner dump; sole list copy protected below
      const counts = {};
      for (const cid of k.cart) counts[cid] = (counts[cid] || 0) + 1;
      let bestIdx = -1, bestKg = -1;
      // DROP is documented as dumping your heaviest NON-list grocery:
      // a duplicate list copy heavier than every decoy was dumped first,
      // throwing away the backup. Duplicates go only when no decoy aboard.
      for (const allowDup of [false, true]) {
        k.cart.forEach((cid, ci) => {
          const protectedItem = race.list.includes(cid) && counts[cid] === 1;
          const isDup = race.list.includes(cid) && counts[cid] > 1;
          if (!protectedItem && (allowDup || !isDup) && GROCERIES[cid].kg > bestKg) {
            bestKg = GROCERIES[cid].kg; bestIdx = ci; }
        });
        if (bestIdx >= 0) break;
      }
      // AI only dumps weight that changes steering: shedding a 0.4kg
      // baguette at 29kg loses top speed and fixes nothing
      if (bestIdx >= 0 && !isHuman(k) && bestKg < 2.5) {
        // 945: a light decoy must not block shedding a heavy duplicate
        let dupIdx = -1, dupKg = 2.5;
        k.cart.forEach((cid, ci) => { if (race.list.includes(cid) && counts[cid] > 1 && GROCERIES[cid].kg >= dupKg) { dupKg = GROCERIES[cid].kg; dupIdx = ci; } });
        if (dupIdx >= 0) { bestIdx = dupIdx; bestKg = dupKg; } else bestIdx = -1;
      }
      if (bestIdx < 0 && isHuman(k) &&
          race._elapsed - (k.dropWarnAt || -99) > 4) { k.dropWarnAt = race._elapsed; // warning throttles read the uncapped clock: race.time freezes at 3600
        race.events.push({ type: 'drop-blocked', kart: k.idx, empty: true }); } // only sole list copies aboard
      if (bestIdx >= 0) {
        const gid = k.cart.splice(bestIdx, 1)[0];
        k.kg = k.cart.reduce((a, cid) => a + GROCERIES[cid].kg, 0);
        k.dropCd = 0.8;
        spawnDropped(race, k, gid);
        race.events.push({ type: 'drop', kart: k.idx, gid, kg: k.kg });
      }
    }

    // grocery pickups (a spinning cart collects nothing). One grocery per
    // kart per step: overlapping spawns/drops used to load 20+ items in a
    // single frame. Missing list items win the slot over decoys.
    const groceryCands = [];
    if (k.spin <= 0 && !k._resetThisStep && !collectedThisStep.has(k.idx)) for (const p of race.pickups) {
      // prefilter before any hypot/object allocation: taken, own-rearm and
      // through-shelves spawns are most of the list, every kart every step
      if (p.taken || (p.rearmMask & (1 << k.idx))) continue; // parked-on-spawn farm / own drop recollect
      if (k.wp % n === 0 && k.lap >= race.laps && (p.seg === 0 || pastCheckout(p))) continue; // past-the-line spawn must not complete the list before the line (extra lap bypass)
      if (claims.get(p) !== k.idx && claimBlocked(p, 'grocery')) continue; // nearest kart at step start wins the spawn, not lowest idx
      if (Math.min(segForward(race, racingSeg(race, k), p.seg ?? racingSeg(race, k)),
                   segForward(race, p.seg ?? racingSeg(race, k), racingSeg(race, k))) > 1) continue; // no collecting through shelves: nearest aisle is the parallel leg itself
      const d = sweptDist(k, p);
      if (d < groceryRadius(race, k, p.gid, input)) groceryCands.push({ p, d, // 936/940: decoys need deliberate line, everywhere

        need: race.list.includes(p.gid) && !k.got.has(p.gid) ? 0 : 1 });
    }
    groceryCands.sort((a, b) => a.need - b.need || a.d - b.d); // distances/need precomputed once, not per comparison
    for (const { p } of groceryCands) {
      if (true) {
        let swappedOut = [];
        const g = GROCERIES[p.gid];
        if (!isHuman(k) && aiRefusesGrocery(race, k, p.gid)) continue; // 941/943
        const needIt = race.list.includes(p.gid) && !k.got.has(p.gid);
        if (k.kg + g.kg > CART_CAP_KG + 1e-9) { // epsilon: exactly 34.0kg must fit, float sums overshoot by 1e-14
          // Full cart: a missing list item swaps out the minimum dumpable
          // weight that fits it, so the list can never softlock and a
          // 7kg dumbbell is not dumped to fit a baguette. Anything else
          // is refused. Weight never exceeds the cap.
          const dumped = needIt ? makeRoomFor(race, k, g.kg) : null;
          if (!dumped) {
            if (isHuman(k) && race._elapsed - (k.fullWarnAt || -9) > 4) { k.fullWarnAt = race._elapsed; race.events.push({ type: 'cart-full', kart: k.idx }); }
            if (needIt || (isHuman(k))) break; // refused pickup keeps the slot: CART FULL must not load a smaller decoy the same step
            continue;
          }
          swappedOut = dumped;
          for (const cid of dumped) { spawnDropped(race, k, cid); race.events.push({ type: 'swap-drop', kart: k.idx, gid: cid }); }
        }
        p.taken = 1; p.respawn = race.list.includes(p.gid) ? (race.track.pts.length <= 6 ? 2.5 : 3.5) : 6 /* 995: 6-seg tracks ran 21-28% extra laps vs ~0 on 10-seg: only 12 list copies, respawn faster */ /* 696: leader taking the last copy left trailers an empty spawn for 6s; 15% of AI ran an extra lap */; p.rearmKart = k.idx; p.rearmMask = (p.rearmMask || 0) | (1 << k.idx); // collector must leave the radius before this spawn rearms for them
        if (p.dropped) { // one-shot: a dropped turkey must not respawn forever as a farmable spawn
          const di = race.pickups.indexOf(p); if (di >= 0) race.pickups.splice(di, 1);
        }
        k.cart.push(p.gid);
        k.kg = k.cart.reduce((a, cid) => a + GROCERIES[cid].kg, 0); // recompute: no float drift
        const wasMissing = race.list.includes(p.gid) && !k.got.has(p.gid);
        if (race.list.includes(p.gid)) k.got.add(p.gid);
        if (wasMissing && listComplete(race, k) && !k.listDoneAt) k.listDoneAt = race.time;
        collectedThisStep.add(k.idx);
        race.events.push({ type: 'grocery', kart: k.idx, gid: p.gid, kg: k.kg, listItem: wasMissing, swapped: swappedOut.slice() }); // banner must show the swap, not be overwritten by it
        break; // one grocery per step (refusals above fall through to the next candidate)
      }
    }
    // item boxes
    const heldBeforeBoxes = !!k.item; // a box picked up this step must not warn "already holding" about itself
    for (const { b, d: boxD } of race.boxes.map(b => ({ b, d: sweptDist(k, b) })).sort((a2, b2) => a2.d - b2.d)) { // nearest box, not array order: at the midpoint the farther box was taken; distances precomputed, not per comparison
      if (k.spin > 0 || k._resetThisStep) break;
      if (b.taken) continue;
      if (claims.get(b) !== k.idx && claimBlocked(b, 'box')) continue; // nearest kart wins the box, not lowest idx
      const boxNear = boxD < 44 &&
        Math.min(segForward(race, racingSeg(race, k), b.seg ?? racingSeg(race, k)),
                 segForward(race, b.seg ?? racingSeg(race, k), racingSeg(race, k))) <= 1; // no refill through shelves, nor from the box you used your item on
      if (boxNear && heldBeforeBoxes && k.item && !(useItem && hadItem) && isHuman(k) &&
          race._elapsed - (k.itemWarnAt || -9) > 4) { k.itemWarnAt = race._elapsed; // warning throttles read the uncapped clock: race.time freezes at 3600
        race.events.push({ type: 'item-held', kart: k.idx, item: k.item }); } // driving over a box empty-handed-looking must explain itself
      if (boxNear && !k.item && (k.boxCd > 0 || k.boxRearm) && isHuman(k) &&
          race._elapsed - (k.boxWarnAt || -9) > 4) { k.boxWarnAt = race._elapsed; // warning throttles read the uncapped clock: race.time freezes at 3600
        race.events.push({ type: 'box-cooldown', kart: k.idx }); } // empty-handed over a box in refill cooldown must explain itself too
      if (!k.item && !(k.shield > 0) && k.boxCd <= 0 && !k.boxRearm && boxNear) { // 883 // parked on a box must not farm refills: leave the radius to rearm
        b.taken = 1; b.respawn = 14; // 938: 40 item uses/race, shield/freezer spam
        // odds by rank NOW, not the position field from the start of the
        // step: overtaking into P1 this frame must not draw trailer odds
        const rankNow = rankNowFor(k); // derived progress for the whole field, not stale fields
        k.item = pickItem(rankNow, safeRand(race)); boxedThisStep.add(k.idx);
        race.events.push({ type: 'box', kart: k.idx, item: k.item });
        break; // one box per step: overlapping boxes must not warn/fire twice
      }
    }
    // use item
    if (useItem && !hadItem && !k.item && !k._shieldPre && isHuman(k) &&
        race._elapsed - (k.useWarnAt || -99) > 4) { k.useWarnAt = race._elapsed; // warning throttles read the uncapped clock: race.time freezes at 3600 // a pre-raised shield is not an empty press
      race.events.push({ type: 'use-blocked', kart: k.idx, empty: true }); } // pressing SPACE empty-handed must not read as a dead key
    const wastefulUse = (k.item === 'shield' && k.shield > 6) || (k.item === 'coupon' && k.boost > 1.65);
    if (useItem && hadItem && k.item && (wastefulUse || k.spin > 0 || k._resetThisStep) && isHuman(k) &&
        race._elapsed - (k.useWarnAt || -99) > 4) { k.useWarnAt = race._elapsed; // warning throttles read the uncapped clock: race.time freezes at 3600
      race.events.push({ type: 'use-blocked', kart: k.idx, item: k.item, spin: k.spin > 0 }); } // kept item must not read as a dead SPACE key
    if (useItem && hadItem && k.item && k.spin <= 0 && !wastefulUse && !k._resetThisStep) { // freezer from the teleport landing spot hit targets never driven to; item kept // near-full refresh must not eat the item for +0.01s
      const id = k.item; k.item = null; k.boxCd = 4; // 795: refill cadence, not just next-frame // using an item on a box must not refill next frame
      armBoxRearm(race, k); // ...nor after parking on it (or its respawn) for the cooldown: leave the radius first
      let itemHits = 0, itemTargets = 0, itemBlocked = 0; // freezer feedback: connected, whiffed, or only protected targets
      if (id === 'coupon') k.boost = Math.max(k.boost, 2.2);
      else if (id === 'shield') k.shield = Math.max(k.shield, 8);
      else if (id === 'peel') {
        const back = (k.vx * Math.cos(k.angle) + k.vy * Math.sin(k.angle)) < -30 ? 55 : -55; // trail travel, not the nose, when reversing; current velocity, k.speed is step-start (606)
        let sx = k.x + Math.cos(k.angle) * back, sy = k.y + Math.sin(k.angle) * back;
        const sd = legDist(race, k, sx, sy), sWall = track.width / 2 + 40; // own aisle band, not through the shelves
        if (sd.d > sWall) { sx = sd.x + (sx - sd.x) / sd.d * sWall; sy = sd.y + (sy - sd.y) / sd.d * sWall; }
        race.slicks.push({ x: sx, y: sy, owner: k.idx, life: 14, age: 0, ownerClear: false,
          seg: racingSeg(race, k) }); // own leg, not nearest parallel aisle (see spawnDropped)
        if (race.slicks.length > 24) race.slicks.splice(0, race.slicks.length - 24); // bounded like dropped goods
      }
      else if (id === 'freezer') {
        refreshProgress(); // targets that already moved this step must not be ranged on last step's progress
        const physSeg = o => trackDist(track, o.x, o.y).seg; // physical leg, matching aiShouldUseItem: early bank must not whiff the blast
        const kSeg = physSeg(k); // 839 lap-blind physical gap, matching the AI gate
        const freezerInRange = race.karts.filter(o => o !== k && !o.finished &&
          physGap(race, k, o) > 0 && physGap(race, k, o) < 1.6 &&
          segForward(race, kSeg, physSeg(o)) <= 1 && Math.hypot(o.x - k.x, o.y - k.y) < 750)
          .sort((a,b) => physGap(race, k, a) - physGap(race, k, b)); // nearest physical first, not lap-inflated progress
        // 707: protected rivals filled the nearest-3 slots and the blast
        // whiffed while a hittable 4th rival drove on: nearest 3 HITTABLE
        const freezerTargets = freezerInRange.filter(o =>
          !(o.spin > dt || o.chill > dt || o.grace > 0 || o._graceStart)).slice(0, 2); // 1045: 192-race audit hits/use 1.73 still dwarfed coupon after 1033 duration cut; nearest 2 hittable only (689 was 3)
        itemTargets = freezerInRange.length; itemBlocked = freezerInRange.filter(o => o.spin > dt || o.chill > dt || o.grace > 0 || o._graceStart).length; // 741: over-cap hittable rivals were reported blocked/protected
        for (const o of freezerTargets) {
          if (o === k || o.finished) continue;
          if (physGap(race, k, o) > 0 && physGap(race, k, o) < 1.6 &&
              segForward(race, kSeg, physSeg(o)) <= 1 && // blast does not pass through shelves (seg+2 serpent = parallel aisle)
              Math.hypot(o.x - k.x, o.y - k.y) < 750) {
            if (o.spin > dt || o.chill > dt || o.grace > 0 || o._graceStart) { itemBlocked++; continue; } // already out/chilled/in hit-grace: blast must not waste their shield or double-hit; a spin/chill expiring this step is over, whichever index fired
            if (o.shield > 0 || o._shieldStart) { o.shield = 0; o._shieldStart = false; o.grace = Math.max(o.grace || 0, 0.8); itemHits++; race.events.push({ type: 'shield-save', kart: o.idx, owner: k.idx }); } // grace: a second blast/slick this moment cannot double-hit
            else { o.chill = Math.max(o.chill, 1.6); o._chillFresh = true; itemHits++; race.events.push({ type: 'chilled', kart: o.idx, owner: k.idx }); } // 896: 2.5s x0.55 on 3 targets dwarfed coupon/peel
          }
        }
      }
      if (id === 'freezer' && itemHits === 0) k.boxCd = 6; // 944: all-protected whiff pays same as empty // 882: empty freezer dump re-rolled in 2.2s while AI held 14s; whiff pays a longer refill
      race.events.push({ type: 'use-item', kart: k.idx, item: id, hits: itemHits, targets: itemTargets, blocked: itemBlocked });
    }
    // slicks: nearest first, not array order (a 39px slick consumed before the 5px one under the kart)
    for (const { s, d: slickD } of race.slicks.map(s => ({ s, d: sweptDist(k, s) })).sort((a2, b2) => a2.d - b2.d)) { // distances precomputed, not per comparison
      if (s.life <= 0) continue; // consumed slicks must not spin a second kart this step
      if (!(s.age > 0.05)) continue; // 695: 0.12s arming let a 58px tailgater at 400px/s cross unarmed (peel whiffed on the closest threat); 0.05 still gives a reaction frame
      if (s.owner === k.idx) {
        // clearing must happen on this aisle: being far away through the
        // shelves on a parallel aisle does not arm your own slick
        if (Math.hypot(k.x - s.x, k.y - s.y) > 58 &&
            Math.min(segForward(race, racingSeg(race, k), s.seg ?? racingSeg(race, k)),
                     segForward(race, s.seg ?? racingSeg(race, k), racingSeg(race, k))) <= 1) s.ownerClear = true;
        // grace while pulling away, and while still sitting on it after a
        // stop: only a kart that left and came back can spin on its own slick
        if (s.age > 3 && Math.hypot(k.x - s.x, k.y - s.y) <= 58) s.ownerClear = true; // 799: parking 41-58px away kept immunity: kart+slick = free roadblock (778 residual) // 778: camping on your own slick was permanent immunity (roadblock exploit)
        if (!s.ownerClear) continue;
      }
      // nearest eligible kart takes the slick, not the lowest index:
      // a far kart at the radius edge used to spin (and consume it)
      // while a rival sitting on the slick centre drove on untouched
      // step-start distance for every kart: sweptDist mixed moved
      // rivals' swept segment with unmoved rivals' point distance, so
      // the same physical layout spun a different kart by index order
      const startD = o => Math.hypot((o._prevX ?? o.x) - s.x, (o._prevY ?? o.y) - s.y);
      // same rule as the post-collision pass: a nearer kart that cannot
      // take it (grace/spin/reset) still blocks, so the outcome does not
      // depend on whether the kart drove or was shoved into place
      const nearerRival = slickD < 46 && race.karts.some(o => o !== k && !o.finished && // 1034 peel radius 40->46 (weakest item)
        o.spin <= dt && !(o.grace > 0) && !o._graceStart && !o._resetThisStep && // 710: only a nearer kart that CAN take it blocks; a grace/spin kart parked on the centre blocked it for the whole field without consuming it
        !(s.owner === o.idx && !s.ownerClear) && startD(o) < 46 && // blocker must be inside the radius (632): a rival 50px away delayed the spin a step // 1034 peel radius 40->46 (weakest item)
        Math.min(segForward(race, racingSeg(race, o), s.seg ?? racingSeg(race, o)),
                 segForward(race, s.seg ?? racingSeg(race, o), racingSeg(race, o))) <= 1 &&
        startD(o) < startD(k));
      if (!nearerRival && slickD < 46 && k.spin <= 0 && !k._resetThisStep && !(k.grace > 0) && !k._graceStart && // 1034 peel radius 40->46 (weakest item)
          Math.min(segForward(race, racingSeg(race, k), s.seg ?? racingSeg(race, k)),
                   segForward(race, s.seg ?? racingSeg(race, k), racingSeg(race, k))) <= 1) { // no spinning through the shelves from a parallel aisle
        if (k.shield > 0 || k._shieldStart) { k.shield = 0; k._shieldStart = false; k.grace = Math.max(k.grace || 0, 0.8); s.life = 0; race.events.push({ type: 'shield-save', kart: k.idx, owner: s.owner }); } // grace: stacked slicks cannot spin you the same step the shield saves you
        else { k.spin = 1.1; k.grace = 1.9; k.driftCharge = 0; s.life = 0; race.events.push({ type: 'spin', kart: k.idx, owner: s.owner }); } // grace outlasts the spin: stopping on a second slick must not chain-spin with no reaction frame
      }
    }
    k.speed = k.vx * Math.cos(k.angle) + k.vy * Math.sin(k.angle);
  }
  // slick ageing
  for (const s of race.slicks) { s.life -= dt; s.age = (s.age || 0) + dt; }
  race.slicks = race.slicks.filter(s => s.life > 0);

  // kart-kart collisions (circle push, heavier cart wins)
  const collided = new Set();
  const preColl = new Map(race.karts.map(k => [k.idx, { x: k.x, y: k.y }])); // collision travel is travel: swept post-collision checks use this segment
  // iterate separation: one i<j pass left three stacked karts still
  // overlapping (the last pair pushed a kart back into the first pair);
  // impulse/contact counting stays on the first pass only
  const wallClampKart = k => {
    const td2 = legDist(race, k, k.x, k.y), wallD2 = track.width / 2 + 40 /* 691: +70 let Bakery Bends karts reach the parallel aisle centre (168px); +40 matches the spawn band */; // own shelf wall: separation must not shove a kart through to a parallel aisle
    k.off = td2.d > track.width / 2; // separation shoved it off the lane: HUD/stats must not read last step's off flag
    if (td2.d > wallD2) {
      const ux = (k.x - td2.x) / td2.d, uy = (k.y - td2.y) / td2.d;
      k.x = td2.x + ux * wallD2; k.y = td2.y + uy * wallD2;
      const outward = k.vx * ux + k.vy * uy; // position-only clamp left the kart grinding into the shelves
      if (outward > 0) { k.vx -= ux * outward; k.vy -= uy * outward; }
    }
  };
  for (let iter = 0; iter < 28; iter++) { // 8 passes left an 8-kart stack 30px apart (target 58): iterate to separation, break when clean (590)
  let anyOverlap = false;
  for (let i = 0; i < race.karts.length; i++) for (let j = i + 1; j < race.karts.length; j++) {
    const a = race.karts[i], b = race.karts[j];
    if (a.finished || b.finished) continue; // finished carts coast clear, never block
    { const sd = Math.abs(racingSeg(race, a) - racingSeg(race, b));
      if (Math.min(sd, n - sd) > 1) { // 830: seg-diff>=2 corner overlap ghosted through each other; collide only if the midpoint is in either kart's aisle band (through-shelf midpoint is in neither)
        const mx2 = (a.x + b.x) / 2, my2 = (a.y + b.y) / 2;
        if (Math.hypot(b.x - a.x, b.y - a.y) >= 58 || legDist(race, a, mx2, my2).d > 45 || legDist(race, b, mx2, my2).d > 45) continue; // 830: midpoint must be in BOTH bands: through-shelf midpoint was 78-89px from each leg, corner midpoint sits on the shared leg
      } } // no collision through shelves: parallel-aisle karts 47px apart through the shelf block pushed/spun each other (589)
    let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d < 58) { anyOverlap = true;
      collided.add(a); collided.add(b);
      if (d <= 0.01) { // exactly stacked (reset/staging): separate deterministically
        // dx/dy must stay d long: a unit dx with d=0.01 made ux=100 and
        // launched both karts to opposite shelf walls (1570px apart)
        dx = Math.cos(a.angle + Math.PI / 2) * 0.01;
        dy = Math.sin(a.angle + Math.PI / 2) * 0.01; d = 0.01;
      }
      const push = 58 - d, ux = dx / d, uy = dy / d; // full separation, split by weight
      const wa = 1 + a.kg / 12, wb = 1 + b.kg / 12;
      a.x -= ux * push * (wb / (wa + wb)); a.y -= uy * push * (wb / (wa + wb));
      b.x += ux * push * (wa / (wa + wb)); b.y += uy * push * (wa / (wa + wb));
      const rel = (b.vx - a.vx) * ux + (b.vy - a.vy) * uy;
      if (iter === 0 && rel < 0) { // impulse once: later passes only separate positions
        const imp = -rel * 1.25; // 1063: 0.55 left rel'=0.45rel still approaching, multi-step re-collision + bulldozer push; 1.25 = restitution 0.25
        a.vx -= ux * imp * (wb / (wa + wb)); a.vy -= uy * imp * (wb / (wa + wb));
        b.vx += ux * imp * (wa / (wa + wb)); b.vy += uy * imp * (wa / (wa + wb));
        // one crash counts once (was: every substep of contact, so a single
        // scrape farmed the contact achievement); light taps don't count
        if (rel < -90) { // 998: 12.6 contacts/kart-race made the achievement free; count real crashes only, physics unchanged // per-kart cooldown: a's recent crash must not erase b's first contact
          if (a.contactCd <= 0) { a.contact++; a.contactCd = 0.6; }
          if (b.contactCd <= 0) { b.contact++; b.contactCd = 0.6; }
        }
      }
    }
  }
  // Wall-clamp inside the iteration, not after it: clamping only at the
  // end shoved a wall-stacked trio back into each other (11px apart
  // after separation had spread them), and the overlap survived the step.
  for (const k of collided) if (!k.finished) wallClampKart(k);
  if (!anyOverlap) break;
  }
  // 711: cap one step's separation travel at 40px: an 8-kart stack
  // teleported the outer karts 206px in one step, through slicks,
  // groceries and checkpoint planes (post-collision checks then
  // collected as if driven). Remaining overlap separates next steps.
  for (const k of collided) { const pre = preColl.get(k.idx);
    let dx = k.x - pre.x, dy = k.y - pre.y;
    // 796: separation created energy: a compressed train at 300px/s pushed
    // its leader 408px/s average, past the forward cap (747). Cap the
    // forward component of separation travel for moving karts; a
    // stationary stack still separates fully sideways/backwards.
    const fx = Math.cos(k.angle), fy = Math.sin(k.angle), fwdSep = dx * fx + dy * fy;
    if (Math.abs(k.speed) > 60 && fwdSep > 4) { k.x -= fx * (fwdSep - 4); k.y -= fy * (fwdSep - 4); dx = k.x - pre.x; dy = k.y - pre.y; }
    const d = Math.hypot(dx, dy);
    if (d > 40) { k.x = pre.x + dx / d * 40; k.y = pre.y + dy / d * 40; } }
  // Post-collision interactions: separation can shove a kart onto a
  // grocery/box/slick or across the checkout after its own turn already
  // ran. Ending the step inside the radius but collecting/spinning/
  // finishing only next step (if it stayed there) made crash outcomes
  // depend on step phase. Same guards as the main pass: claims, one
  // grocery/box per step, seg tags, spin/grace/shield snapshots.
  if (collided.size) {
    const postDist = (k, q) => segDist(q.x, q.y, preColl.get(k.idx), k).d;
    const segOk = (k, q) => Math.min(segForward(race, racingSeg(race, k), q.seg ?? racingSeg(race, k)),
      segForward(race, q.seg ?? racingSeg(race, k), racingSeg(race, k))) <= 1;
    const collectGrocery = (k, p) => {
      const g = GROCERIES[p.gid];
      const needIt = race.list.includes(p.gid) && !k.got.has(p.gid);
      let swappedOut = [];
      if (k.kg + g.kg > CART_CAP_KG + 1e-9) {
        const dumped = needIt ? makeRoomFor(race, k, g.kg) : null;
        if (!dumped) {
          if (isHuman(k) && race._elapsed - (k.fullWarnAt || -9) > 4) { k.fullWarnAt = race._elapsed; race.events.push({ type: 'cart-full', kart: k.idx }); }
          return false;
        }
        swappedOut = dumped;
        for (const cid of dumped) { spawnDropped(race, k, cid); race.events.push({ type: 'swap-drop', kart: k.idx, gid: cid }); }
      }
      p.taken = 1; p.respawn = race.list.includes(p.gid) ? (race.track.pts.length <= 6 ? 2.5 : 3.5) : 6 /* 995: 6-seg tracks ran 21-28% extra laps vs ~0 on 10-seg: only 12 list copies, respawn faster */ /* 696: leader taking the last copy left trailers an empty spawn for 6s; 15% of AI ran an extra lap */; p.rearmKart = k.idx; p.rearmMask = (p.rearmMask || 0) | (1 << k.idx);
      if (p.dropped) { const di = race.pickups.indexOf(p); if (di >= 0) race.pickups.splice(di, 1); }
      k.cart.push(p.gid);
      k.kg = k.cart.reduce((a, cid) => a + GROCERIES[cid].kg, 0);
      if (race.list.includes(p.gid)) k.got.add(p.gid);
      if (needIt && listComplete(race, k) && !k.listDoneAt) k.listDoneAt = race.time;
      collectedThisStep.add(k.idx);
      race.events.push({ type: 'grocery', kart: k.idx, gid: p.gid, kg: k.kg, listItem: needIt, swapped: swappedOut.slice() });
      return true;
    };
    // missing list grocery on the final leg, shoved onto it at the line:
    // counts before the checkout, exactly like the main pre-collect
    for (const k of collided) {
      if (k.finished || k.spin > 0 || k._resetThisStep || collectedThisStep.has(k.idx)) continue;
      if (!(k.wp % n === 0 && k.lap >= race.laps && !listComplete(race, k) &&
          Math.hypot(k.x - track.pts[0].x, k.y - track.pts[0].y) < track.width)) continue;
      for (const p of [...race.pickups].sort((a, b) => postDist(k, a) - postDist(k, b))) { // nearest first, as main pre-collect (630)
        if (p.taken || (p.rearmMask & (1 << k.idx)) || p.seg !== ((k.wp - 1) % n + n) % n || pastCheckout(p)) continue; // final-leg tag past the plane is past the line
        if (claims.get(p) !== k.idx && claimBlocked(p, 'grocery')) continue;
        if (!race.list.includes(p.gid) || k.got.has(p.gid)) continue;
        if (postDist(k, p) >= 46) continue;
        if (collectGrocery(k, p)) break; // a refused copy must not block a lighter missing copy, as in the main pre-collect
      }
    }
    // checkpoint / checkout crossed by the shove
    for (const k of collided) {
      if (k.finished || k._advanced || (k.wp % n === 0 && (k.spin > 0 || k._spinCross))) continue; // 806/739 post-collision path too
      const td = trackDist(track, k.x, k.y), next = track.pts[k.wp % n];
      const proxR = k.wp % n === 0 ? 60 : track.width * 0.95;
      const inAisle = legDist(race, k, k.x, k.y).d <= track.width / 2 + 40 /* 691: +70 let Bakery Bends karts reach the parallel aisle centre (168px); +40 matches the spawn band */;
      const pa3 = track.pts[((k.wp - 1) % n + n) % n];
      const along3 = (k.x - next.x) * (next.x - pa3.x) + (k.y - next.y) * (next.y - pa3.y);
      if (!((segDist(k.x, k.y, track.pts[((k.wp - 1) % n + n) % n], next).d <= track.width / 2 + 20 &&
            Math.hypot(k.x - next.x, k.y - next.y) < proxR && (k.wp % n !== 0 || along3 >= 0)) || // 826: post-collision proximity also banked before the plane
          (inAisle && td.seg === k.wp % n &&
           along3 >= (k.wp % n === 0 ? 0 : -40 * Math.hypot(next.x - pa3.x, next.y - pa3.y))))) continue; // same checkpoint-plane gate as the main pass, checkout included: a shove banked the finish 40px before the line the main pass requires crossing; racing-leg proximity (608)
      const ra = track.pts[((k.wp - 1) % n + n) % n], rb = track.pts[k.wp % n];
      const rAng = Math.atan2(rb.y - ra.y, rb.x - ra.x);
      const shoveV = k.vx * Math.cos(rAng) + k.vy * Math.sin(rAng);
      if (shoveV < -20) continue; // backwards shove banks nothing
      if (k.wp % n === 0 && along3 < 0 && shoveV <= 20) continue; // 750: stationary kart shoved into radius finished before gantry
      k._advanced = true; k.wp++;
      if (k.wp % n === 1 && k.wp > 1) {
        if (k.lap >= race.laps) {
          if (listComplete(race, k)) {
            k.finished = true; k._finishSeq = (race._finishSeq = (Number.isInteger(race._finishSeq) ? race._finishSeq : 0) + 1);
            const pre = preColl.get(k.idx);
            const frac = 1; // collision phase is after movement (631): interpolating the shove stamped mid-step and outranked a main-pass crosser at frac 0.94
            k.finishTime = Math.max(0.001, race.time - dt + frac * dt,
              ...race.karts.filter(o => o !== k && o.finished && !(o._finishAt >= race._elapsed)).map(o => o.finishTime)); // monotonic vs earlier steps at the cap, as in the main pass (604)
            k._finishAt = race._elapsed;
            if (k.listDoneAt > k.finishTime) k.listDoneAt = k.finishTime; // pre-collect stamped step-end, as in the main pass
            k.progress = 10000 - k.finishTime;
            k.spin = 0; k.boost = 0; k.chill = 0; k.shield = 0; k.drift = 0; k.driftCharge = 0;
            k.wrongWay = false; k.off = false; k.item = null; k.grace = 0; k.boxCd = 0;
            k.dropCd = 0; k.resetCd = 0; k.contactCd = 0; k.reverseT = 0; k.stuck = 0;
            k.wrongWarned = false; k.boxRearm = false; k.boxRearmAt = [];
            race.events.push({ type: 'finish', kart: k.idx, time: k.finishTime });
          } else if (k.warnedLap !== k.lap) {
            k.warnedLap = k.lap; k.lap++;
            race.events.push({ type: 'list-incomplete', kart: k.idx, missing: missing(race, k).length });
          }
        } else {
          k.lap++;
          race.events.push({ type: 'lap', kart: k.idx, lap: k.lap });
        }
      }
    }
    // a shove that pushes a slick owner clear arms ownerClear exactly
    // like driving clear does: collision used to bypass the
    // leave-and-return spin rule (607)
    for (const s of race.slicks) {
      if (s.ownerClear || s.life <= 0) continue;
      const owner = race.karts[s.owner];
      if (owner && collided.has(owner) && Math.hypot(owner.x - s.x, owner.y - s.y) > 58 && segOk(owner, s))
        s.ownerClear = true;
    }
    // groceries / boxes / slicks the shove landed on, nearest first
    const groceryCands = [], boxCands = [], slickCands = [];
    for (const k of collided) {
      if (k.finished || k.spin > 0) continue;
      if (!k._resetThisStep && !collectedThisStep.has(k.idx)) for (const p of race.pickups) {
        if (p.taken || (p.rearmMask & (1 << k.idx))) continue;
        if (k.wp % n === 0 && k.lap >= race.laps && (p.seg === 0 || pastCheckout(p))) continue;
        if (claims.get(p) !== k.idx && claimBlocked(p, 'grocery')) continue;
        if (!segOk(k, p)) continue;
        const d = postDist(k, p);
        if (d < groceryRadius(race, k, p.gid, input)) groceryCands.push({ k, p, d, need: race.list.includes(p.gid) && !k.got.has(p.gid) ? 0 : 1 });
      }
      if (!k._resetThisStep && !boxedThisStep.has(k.idx) && !k.item && !(k.shield > 0) && k.boxCd <= 0 && !k.boxRearm) // 883
        for (const b of race.boxes) {
          if (b.taken) continue;
          if (claims.get(b) !== k.idx && claimBlocked(b, 'box')) continue;
          if (!segOk(k, b)) continue;
          const d = postDist(k, b);
          if (d < 44) boxCands.push({ k, b, d });
        }
      if (!k._resetThisStep && !(k.grace > 0) && !k._graceStart) for (const s of race.slicks) {
        if (s.life <= 0 || !(s.age - dt > 0.05)) continue; // 709: post-collision kept the old 0.12 arm (695 only fixed main pass): shoved-in tailgaters were immune // slicks aged before collisions: age-dt is the main-pass arming state, else a shove arms it a step early
        if (s.owner === k.idx && !s.ownerClear) continue;
        if (!segOk(k, s)) continue;
        const d = postDist(k, s);
        if (d < 46) slickCands.push({ k, s, d }); // 1034 peel radius 40->46 (weakest item)
      }
    }
    groceryCands.sort((a, b) => a.need - b.need || a.d - b.d);
    const groceryBlocked = new Set();
    for (const { k, p } of groceryCands) {
      if (p.taken || collectedThisStep.has(k.idx) || groceryBlocked.has(k.idx)) continue;
      if (!isHuman(k) && aiRefusesGrocery(race, k, p.gid)) continue; // 941/943
      const needIt = race.list.includes(p.gid) && !k.got.has(p.gid);
      if (!collectGrocery(k, p) && (needIt || (isHuman(k))))
        groceryBlocked.add(k.idx); // refused pickup keeps the slot, as in the main pass
    }
    boxCands.sort((a, b) => a.d - b.d);
    for (const { k, b } of boxCands) {
      if (b.taken || boxedThisStep.has(k.idx) || k.item) continue;
      b.taken = 1; b.respawn = 14; // 938: 40 item uses/race, shield/freezer spam
      const rankNow = rankNowFor(k); // derived progress for the whole field, not stale fields
      k.item = pickItem(rankNow, safeRand(race)); boxedThisStep.add(k.idx);
      race.events.push({ type: 'box', kart: k.idx, item: k.item });
    }
    slickCands.sort((a, b) => a.d - b.d);
    for (const { k, s } of slickCands) {
      if (s.life <= 0 || k.spin > 0 || k.finished) continue;
      if (k.grace > 0 || k._graceStart) continue; // 825: candidates were built before the first slick broke the shield; execution never rechecked grace, so stacked slicks shield-break+spin same step (main pass rechecks every slick)
      // 710: no ineligible-blocker rule post-collision either: a nearer
      // grace/spin/reset kart cannot consume the slick, so it must not
      // shield everyone behind it; nearer ELIGIBLE karts sort first
      if (k.shield > 0 || k._shieldStart) { k.shield = 0; k._shieldStart = false; k.grace = Math.max(k.grace || 0, 0.8); s.life = 0; race.events.push({ type: 'shield-save', kart: k.idx, owner: s.owner }); }
      else { k.spin = 1.1; k.grace = 1.9; k.driftCharge = 0; s.life = 0; race.events.push({ type: 'spin', kart: k.idx, owner: s.owner }); }
    }
  }
  // collision impulses/separation changed velocity and place after
  // speed/progress were computed: HUD, stats and positions must read
  // the post-crash state this step, not the pre-crash snapshot
  for (const k of collided) { // untouched karts keep the speed/progress from their own step
    k.speed = k.vx * Math.cos(k.angle) + k.vy * Math.sin(k.angle);
    if (!k.finished) { k.progress = progressOf(race, k);
      // a crash can reverse a kart along the aisle or shove it off:
      // wrongWay/off must read post-crash state, not lag a full step
      const a2 = track.pts[((k.wp - 1) % n + n) % n], b2 = track.pts[k.wp % n];
      const segAng = Math.atan2(b2.y - a2.y, b2.x - a2.x);
      k.wrongWay = k.spin <= 0 && !k._reversing && k.vx * Math.cos(segAng) + k.vy * Math.sin(segAng) < -80; // a shove during an intentional reverse-out flickered WRONG WAY for a step
      k.off = legDist(race, k, k.x, k.y).d > track.width / 2; }
  }
  for (const k of race.karts) { delete k._shieldPre; delete k._prevX; delete k._prevY;
    delete k._shieldStart; delete k._graceStart; delete k._advanced;
    delete k._chillFresh; delete k._resetThisStep; delete k._reversing; } // step transients must not leak into saves/clones (fresh chill only shields its own step)
  // positions
  const sorted = [...race.karts].sort((a, b) => rankCompare(a, b, race));
  sorted.forEach((k, i) => k.position = i + 1);
  return race;
}

// Public step: substeps large dt so a lag spike can never tunnel through
// checkpoints, walls or pickups; events accumulate across substeps.
function stepRace(race, input, dt) {
  if (!race || typeof race !== 'object') return race; // a null race is a no-op, never a crash
  if (!input || typeof input !== 'object') input = {}; // null input crashed on input.steer below, unlike every other corrupt input
  if (!Number.isFinite(dt) || dt <= 0) { // edge presses on a zero-dt frame queue like a no-step frame (635), stale events must not replay
    const pend = (race._edge && typeof race._edge === 'object') ? race._edge : {};
    for (const f of ['item', 'reset', 'drop', 'left', 'right', 'up', 'down', 'drift', 'autopilot'])
      if (input[f]) pend[f] = true;
    if (Number.isFinite(input.steer) && input.steer !== 0) pend.steer = input.steer;
    race._edge = pend;
    if (Array.isArray(race.events)) race.events.length = 0; else race.events = []; return race; }
  dt = Math.min(dt, 0.25);
  // Fixed 60Hz physics: variable dt made the result frame-rate dependent
  // (30/60/120Hz crowning different champions) and the results
  // fast-forward ran different physics from the live race. Remainder and
  // queued edge presses carry over, so a 120Hz frame that steps nothing
  // must not swallow an item/reset/drop press.
  const H = 1 / 60;
  race._acc = (Number.isFinite(race._acc) ? clamp(race._acc, 0, H) : 0) + dt;
  const pending = (race._edge && typeof race._edge === 'object') ? race._edge : {};
  const inp = Object.assign({}, input);
  for (const f of ['item', 'reset', 'drop']) inp[f] = !!(inp[f] || pending[f]);
  // held inputs queue too: a <16ms steer/drift/throttle tap on a 120Hz
  // frame that steps nothing was silently lost, edge keys were not
  for (const f of ['left', 'right', 'drift', 'autopilot'])
    inp[f] = !!(inp[f] || pending[f]);
  // 1048 analog trigger travel must survive the held-input queue (booleanising made half-pull = full throttle)
  for (const f of ['up', 'down']) {
    const v = typeof inp[f] === 'number' ? (Number.isFinite(inp[f]) ? clamp(inp[f], 0, 1) : 0) : inp[f] ? 1 : 0;
    inp[f] = Math.max(v, pending[f] ? 1 : 0);
  }
  // a queued steer tap beats this frame's explicit steer:0 (mouse sends a
  // finite steer every frame, so a fast flick back to centre swallowed it)
  const steerQueued = Number.isFinite(pending.steer) && pending.steer !== 0 &&
    (!Number.isFinite(input.steer) || input.steer === 0);
  if (steerQueued) inp.steer = pending.steer;
  pending.queuedHeld = ['left','right','up','down','drift','autopilot'].some(f => pending[f] && !input[f]) ||
    steerQueued;
  const steps = Math.floor(race._acc / H + 1e-9);
  if (steps <= 0) {
    race._edge = { item: inp.item, reset: inp.reset, drop: inp.drop,
      left: inp.left, right: inp.right, up: inp.up, down: inp.down,
      drift: inp.drift, autopilot: inp.autopilot, steer: inp.steer };
    race.events = [];
    return race;
  }
  race._acc = Math.max(0, race._acc - steps * H);
  race._edge = {};
  const all = [];
  for (let i = 0; i < steps; i++) {
    stepOnce(race, inp, H); all.push(...race.events); race.events = [];
    inp.item = false; inp.reset = false; inp.drop = false; // edge inputs fire on the first substep only
    if (pending.queuedHeld) { for (const f of ['left','right','up','down','drift','autopilot'])
      if (!input[f]) inp[f] = false; if (!Number.isFinite(input.steer) || input.steer === 0) inp.steer = undefined; } // queued steer fires one substep only
  }
  race.events = all;
  return race;
}

function standings(race) {
  if (!race || typeof race !== 'object') return [];
  sanitizeRace(race); // a fake finish must not rank P1 in results either
  race.karts.forEach((k, i) => sanitizeKart(race, k, i));
  const order = [...race.karts].sort((a, b) => rankCompare(a, b, race)); // never trust stale position fields
  order.forEach((k, i) => k.position = i + 1); // header/won/achievements read position: it must match the sorted order
  return order;
}
function championshipPoints(position) { position = Number.isFinite(position) ? Math.floor(position) : 0;
  return [25, 18, 15, 12, 10, 8, 6, 4][position - 1] || 0; }

const API = {
  GROCERIES, POWER_ITEMS, RACERS, TRACKS, ACHIEVEMENTS, LIST_SIZE,
  weightEffects, pickItem, CART_CAP_KG, createRace, stepRace, listComplete, missing, standings,
  championshipPoints, effProgress, trackDist, pointAt, angDiff, clamp, rng, aiShouldUseItem, resetPoint, aiRefusesGrocery, // 993: exported for cap behaviour tests
  DEPTH: {
    tracks: TRACKS.length,
    checkpoints: TRACKS.reduce((s, t) => s + t.pts.length, 0),
    groceries: GROCERIES.length,
    racers: RACERS.length,
    powerItems: POWER_ITEMS.length,
    achievements: ACHIEVEMENTS.length,
    listSize: LIST_SIZE,
  },
};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
root.SIM = API;
})(typeof window !== 'undefined' ? window : globalThis);
