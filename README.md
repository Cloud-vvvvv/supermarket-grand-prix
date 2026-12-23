# 🛒 SUPERMARKET GRAND PRIX

**HEAVIER CART = FASTER. HARDER TO STEER.**

**Cross CHECKOUT with an incomplete list and the lap doesn't count.**

![Loaded cart, list complete](screenshots/shot1.jpg)

*Shot 1: 30.2 kg, list complete, 122 km/h — steering 53% vs 100% empty.*

**Play: open `game/index.html` — no install. Race 3 laps vs 7 rivals, grab your 6 list items plus optional extras for speed, and be first through CHECKOUT with the list complete. WASD / touch / gamepad.**

**Three decisions:** grab the 7 kg dumbbell you don't need —
+speed, −steering — or stay light for the tight aisles? Dump your heaviest non-list grocery mid-race
to buy steering back? Detour for the last two list items, or cross
CHECKOUT short and owe another lap?

| Cart | Top speed | Steering |
|---|---|---|
| Empty | 75 km/h | 100% |
| Empty + 7 kg dumbbell (not on your list) | 88 km/h | 89% |
| Shot 1's list only (17.1 kg; lists run 9–21 kg) | 107 km/h | 73% |
| 30.2 kg overloaded | 122 km/h | 53% |
| 34 kg (capacity cap) | 126 km/h | 47% |

Extras are speed fuel you can dump; tight aisles reward light, straights reward overload.

**12 aisle tracks · 24 groceries · 8 racers · 4 power-ups · 24 achievements · 12-round championship · 🌐 online 2P room-code races**

You race shopping carts through a 3D supermarket. Every grocery you grab makes your cart **faster** but **harder to
steer**. Carry a **shopping list of 6** — cross **CHECKOUT** with it
incomplete and the finish does not count: another lap.

![Crossed checkout two items short: LIST INCOMPLETE, lap does not count](screenshots/shot2.jpg)

*Shot 2: first across the line, list two items short — no finish, another lap.*

## How it plays

- **8 shoppers** (you start P5), countdown, 3 laps, minimap, nav arrow
  to your nearest missing item, WRONG WAY warnings, confetti results.
- **Gold-ringed groceries** are on your list (glowing ring + light
  pillar). Load piles up visibly in the basket; HUD shows kg/speed/
  steering %. Hard 34 kg cap; a full cart swaps in a missing list item
  (never softlocks). You can dump your heaviest non-list grocery
  (X / DROP) to buy steering back.
- **Item boxes**: 2-FOR-1 BOOST, SPILL SLICK, FREEZER BLAST,
  PRICE-CHECK SHIELD. Odds by position (leaders defence, trailers
  catch-up); held power-up expires after 14 s unused.
- **Drift** (SHIFT): hold through a corner — charge bar gold = ready —
  release for mini-boost; cannot chain-refresh. Off-lane floor is slow;
  contact pushes the lighter cart further.
- **AI rivals** hunt groceries, use items, drift, swerve around slicks
  they can see (point-blank still hits), load to different weights,
  rubber-band mildly. An AI kart stuck for 3–8 s resets to the centreline.

## The 3D supermarket

WebGL 3D, no engine, no external assets: PCF shadow maps, PBR
materials (GGX/fresnel, ceiling-light reflections on polished floor and
chrome carts), procedural detail, ACES tonemapping — one hand-written
shader. Chase camera that pulls back
and widens FOV with speed (further on portrait phones), shelves, freezers,
produce crates, aisle signs, posters, ceiling lights, striped CHECKOUT
gantry, basket carts with drivers, spinning wheels, groceries piled in
the basket with distinct silhouettes (dumbbells, baguettes, cakes,
turkeys, egg crates, cheese). One shared simulation (`game/src/sim.js`)
drives game and tests.

![Mid-race on Snack Serpent, freezer blast ready, list partly ticked](screenshots/shot3.jpg)

*Shot 3: mid-race on Snack Serpent, two list items left, freezer blast in hand.*

## Online multiplayer (2 players)

🌐 ONLINE 2P: host creates a room, shares the 6-character code; guest
joins with it. Same aisle, seed, list and countdown; six AI fill the
grid. Needs internet (PeerJS CDN + free signalling, then direct WebRTC;
no account). Host is referee — guest sends inputs only, host broadcasts
authoritative state 10×/s, so no teleport/forged-cart cheats. Disconnect
= AI takes that cart, race continues; guest can rejoin with the code.
Limits: 2 humans/room; strict symmetric NAT both sides may block joining.

## The cup

- **12 aisle tracks** — Dairy Dash, Produce Loop, Bakery Bends, Frozen Freeway, Snack Serpent, Meat Market GP, Cereal Circuit, Drinks Derby, Bulk Buy Ring, Deli Twist, Garden Centre, Checkout Finale — each with its own layout and theme, widths 175–210; groceries and item boxes
  spawn per segment; list items reappear within 55% of a lap
- **24 groceries** with individual weights (0.4 kg baguette → 7 kg
  dumbbell; 3 groceries + 1–2 item boxes per checkpoint on average, redistributed off the start grid), **8 racers
  (you + 7 named rivals)**, **4 power-ups**, **24 achievements** incl. Heavy hauler (20kg+), Featherweight win, Photo finish (<0.5s), Comeback (P7 to first) (tracked live, with unlock toasts)
- **Championship mode**: 12 rounds, points 25-18-15-12-10-8-6-4, with
  mid-cup resume
- Shopping list of 6 drawn per race; every list item is guaranteed to
  spawn repeatedly around the loop
- **Save data** in localStorage: best time per aisle, championship
  progress, achievements, races/wins, sound and track selection

![First at checkout: results with cart weights](screenshots/shot4.jpg)

*Shot 4: results screen — P1 at 30.2 kg, list complete, cart weights shown.*

## Controls

- Keyboard: WASD/arrows, SHIFT drift, SPACE/E item, X drop, T reset, P pause, R restart, Esc pause, Q menu, L status aloud, M sound; menu: Enter/Space quick race, C championship, V achievements, A/D choose aisle, G auto-gas
- Mouse: hold+move = gas+steer, right button drift
- Touch: steer/GAS/BRAKE/DRIFT/ITEM/DROP, optional AUTO-GAS (menu toggle, G key, or pad Select)
- Gamepad: stick/RT/LT, A item, B drift, Y drop, X reset, Start pause, LB/RB sound, Select auto-gas (menu)
- Screen-reader announcements, reduced motion, safe-area insets, auto-pause on blur, wake lock in race

A race runs about a minute with a complete list — cross short and you
owe another lap (Shot 2: 1:01.8 and still racing). Desktop or mobile
browser, no network assets — open `game/index.html` (keep `game/src/sim.js` beside it; `net.js` too for online). Tracks run 6–10 checkpoints per track.

## Honest notes

stylized low-poly geometry, photo-grade shading (shadow maps/PBR/
tonemapping) — not photoreal models; weak-GPU frame rate unverified
(dynamic resolution mitigates). Online not yet verified across real
NATs. Screenshots are staged real renders (`?shot=1..4`).
`?selftest=1` runs in-browser checks. Tests: `node test.mjs` — 1,793 checks.

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/Cloud-vvvvv/supermarket-grand-prix/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/Cloud-vvvvv/supermarket-grand-prix/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
