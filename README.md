# Imperium Battles

A browser real-time battle game in the style of Total War: Rome II field battles. A Roman legion fights a Gallic war host with thousands of individually simulated soldiers.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. Choose a side (or watch AI vs AI), both armies, the unit size, the time of day and a graphics preset, then deploy and fight. On an M1, Medium graphics with Medium units is the comfortable default.

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | Simulation tests: determinism, melee, brace, missiles, morale, victory, performance. |
| `npm run sim` | Runs a full AI-vs-AI battle headless and prints the result and ms per tick. |
| `npm run build` | Type-checks and builds `dist/`. |
| `art/build.py` | Rebuilds unit models from scratch in Blender. See `art/` and `docs/asset-format.md`. |

## Controls

| Input | Action |
| --- | --- |
| WASD or arrow keys | Move the camera. Hold Shift to move faster. |
| Q / E | Rotate the camera. |
| Mouse wheel | Zoom. |
| Middle-drag | Orbit and tilt. |
| Left click / drag | Select a unit / box-select. Shift adds, Ctrl toggles. |
| Double left click | Select every unit of that type. |
| Right click | Move. Right-click an enemy to attack. |
| Right drag | Set the formation line: width and facing. |
| Double right click | Move or attack at a run. |
| Space | Pause. |
| Backspace | Halt. |
| R / F / X / G | Run by default, fire at will, skirmish, guard. |
| Ctrl+1–9, 1–9 | Set and recall control groups. |
| T / Y / U | Unit abilities: testudo, shield wall or wedge / war cry or inspire / rally. |
| Esc | Pause menu: resume, restart, concede, quit. |
| M | Mute. |

## How it is built

- `src/sim` is the battle simulation. It is deterministic: a fixed 20 Hz tick, a seeded random generator, its own trig, and no engine-dependent math. The same setup and orders always produce the same battle, which is what makes replays exact. Each soldier is an entity with position, facing, health and an animation state. Units add formation, morale, fatigue, ammunition and orders. `ai.ts` is the battle AI.
- `src/game` holds the battle session (time control, AI, command log, replay) and input (selection and orders).
- `src/render` draws the battle with three.js. Soldiers are instanced per model and level of detail, and animated on the GPU from vertex animation textures. `world.ts` is the terrain, grass, trees, sky and light. `battlerender.ts` maps simulation state to instances, projectiles, particles and ground markers.
- `src/ui` is the DOM HUD and the setup and results screens. `src/audio` is a fully synthesised soundscape.
- `art/` is a Blender pipeline. It builds soldiers from MakeHuman bodies with fitted kit, authors animation clips, bakes textures and exports models in the format in `docs/asset-format.md`.

## Verification

- `npm test` covers the simulation's behaviour and determinism.
- In development, `window.driver` (from `src/dev/driver.ts`) starts battles, gives orders through real pointer events, runs the simulation, captures frames to `shots/`, checks replays against the original battle's state hash, and benchmarks frames.
- `.audit/*.tsv` are decision logs from the build.
