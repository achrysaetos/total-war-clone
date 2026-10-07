# Imperium Battles

A real-time tactical battle game for the browser, in the style of the field battles in Total War: Rome II. A Roman legion meets a Gallic war host, and every one of up to 5,000 soldiers is simulated individually.

![A Roman battle line advancing under sling fire](docs/media/battle.gif)

The full 14-second clip is [docs/media/battle.mp4](docs/media/battle.mp4). It was rendered frame by frame from the game itself.

| | |
| --- | --- |
| ![Hastati advancing in line](docs/media/legion-advance.jpg) | ![The lines meet](docs/media/clash.jpg) |
| ![The battle HUD with a unit selected](docs/media/battle-hud.jpg) | ![The battlefield from above](docs/media/aerial.jpg) |
| ![Roman cavalry at the gallop](docs/media/cavalry.jpg) | ![The Apennine Valley map](docs/media/apennine-valley.jpg) |

## Features

- **Battles of thousands.** Up to 20 units per side. Each soldier has a position, facing, health and animation, and fights the man in front of him. Units keep formation, flow into melee, and hold together while they fight.
- **Rome II rules.** Melee hit chance and damage use Rome II's formulas, including armour, armour-piercing damage and charge bonuses. Spearmen brace against cavalry. Arrows, javelins and sling stones fly real arcs and land on whoever is there, and shields block from the front. Units have morale that wavers, breaks, rallies and shatters, and fatigue that slows them.
- **Abilities.** Testudo, shield wall, wedge, war cry, rally and inspire, each with its own cooldown.
- **Battle AI.** The AI holds a battle line, screens with skirmishers, flanks with cavalry, avoids braced spears, uses abilities and finishes broken armies. It can play either side, or both.
- **Two armies.** Rome fields hastati, triarii, velites, Cretan archers, equites and the general's bodyguard. The Arverni field sword and spear warbands, skirmishers, slingers, noble horse and the chieftain's bodyguard.
- **Three battlefields.** Etruscan Hills, Apennine Valley and the Plain of the Arverni, in three lighting moods: late afternoon, midday and overcast. Grass bends in the wind and gets trampled to mud where men fight.
- **The full battle loop.** A custom battle screen, deployment inside a marked zone, the battle itself, a results screen, and an exact replay of the battle you just fought.
- **Total War controls.** Drag-to-set formations, control groups, run and attack orders, fire at will, skirmish and guard modes, unit cards, unit banners, a minimap and edge panning.
- **Procedural sound.** Clashing steel, marching feet, volleys, war horns and victory stingers, all synthesised in code.

| | | |
| --- | --- | --- |
| ![Setup screen](docs/media/setup.jpg) | ![Hastati model](docs/media/hastati.jpg) | ![Gallic swordsman model](docs/media/gaul-swordsman.jpg) |

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. Choose a side (or watch AI vs AI), both armies, the map, unit size, time of day and graphics preset. Then deploy and fight. On an Apple M1, Medium graphics with Medium unit size runs comfortably.

| Command | What it does |
| --- | --- |
| `npm test` | Runs the simulation tests: determinism, melee, brace, missiles, morale, abilities, pathing, AI, cohesion, victory, performance. |
| `npm run sim` | Runs a full AI-vs-AI battle headless and prints the result and the milliseconds per tick. Add `-- --map=21` for another map. |
| `npm run build` | Type-checks and builds `dist/`. |
| `art/build.sh [ids]` | Rebuilds unit models in Blender with the MakeHuman add-on. A full rebuild takes 30 to 40 minutes. |
| `node art/validate.mjs` | Checks every model against `docs/asset-format.md`. |

## Controls

| Input | Action |
| --- | --- |
| WASD, arrow keys or the screen edge | Move the camera. Hold Shift to move faster. |
| Q / E | Rotate the camera. |
| Mouse wheel | Zoom. |
| Middle-drag | Orbit and tilt. |
| Left click / drag | Select a unit, or box-select. Shift adds and Ctrl toggles. |
| Double left click | Select every unit of that type. |
| Right click | Move. Right-click an enemy to attack. |
| Right drag | Set the formation line, with its width and facing. |
| Double right click | Move or attack at a run. |
| Space | Pause. |
| Backspace | Halt. |
| R / F / X / G | Run by default, fire at will, skirmish, guard. |
| Ctrl+1–9, 1–9 | Set and recall control groups. |
| T / Y / U | Unit abilities: testudo, shield wall or wedge / war cry or inspire / rally. |
| Esc | Pause menu: resume, restart, concede, quit. |
| M | Mute. |

## How it is built

- **`src/sim`** is the battle simulation. It is deterministic: a fixed 20 Hz tick, a seeded random generator and its own trigonometry, so every JavaScript engine computes the same battle. The same setup and orders always produce the same battle, which is what makes replays exact. `ai.ts` is the battle AI and `nav.ts` plans paths around formations.
- **`src/game`** holds the battle session, which manages time control, the AI, the command log and replays. It also holds input: selection and orders.
- **`src/render`** draws the battle with three.js. Soldiers are instanced per model and level of detail, and animated on the GPU from vertex animation textures, so each model costs one draw call per level of detail. `world.ts` builds the terrain, grass, trees, sky and light.
- **`src/ui`** is the HUD and the setup and results screens. `src/audio` is the soundscape.
- **`art/`** is a Blender pipeline. It builds each soldier from a MakeHuman body with fitted armour, clothing and weapons, keyframes the animation clips, bakes textures and exports three levels of detail. The output format is in `docs/asset-format.md`.

## Verification

- `npm test` checks the simulation's behaviour and determinism. Most tests were confirmed to fail when their mechanic is deliberately broken.
- `window.driver` (`src/dev/driver.ts`) is available in development, or on a build with `?driver=1`. It starts battles, gives orders through real pointer events, runs the simulation, captures frames to `shots/`, records trailers, checks a replay against the original battle's state hash, and benchmarks frames.
- `.audit/*.tsv` are decision logs from the build.

## Known limitations

- Up close, mail reads as speckle rather than rings, and hair and moustaches are angular.
- There are no sieges, naval battles or campaign map.
- Unit models are about 305 MB, almost all of it vertex animation data.

This is a fan-made homage. It contains no assets, names or data from Total War or Creative Assembly.
