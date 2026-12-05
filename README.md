# TURRINI-OPEN-WORLD

A 3D open-world driving / walking game built with **Babylon.js 9** and the **Havok** physics
engine (WebAssembly). The game engine is written in **TypeScript** and embedded in a **native
Android app** (Kotlin + Jetpack Compose shell hosting a hardware-accelerated WebView).

Everything is generated procedurally — city, vehicles, characters, textures and sounds — so the
repository contains no third-party art or audio.

## Project structure

```
TURRINI-OPEN-WORLD/
├── game/                        # web root of the game (what ships inside the APK)
│   ├── index.html               # HUD, menus, touch controls (DOM overlay)
│   └── assets/
│       ├── models/              # prop blueprints (trees, lamps, benches…)
│       ├── textures/            # generated PNG textures + night "lit" window maps
│       ├── vehicles/            # vehicle blueprints (geometry + physics tuning)
│       ├── characters/          # character blueprints (proportions, colours, animation)
│       ├── buildings/           # building archetypes per district
│       └── sounds/              # generated WAV sound effects
├── src/
│   ├── core/                    # Game (main loop), Engine, SaveManager, CameraRig
│   ├── world/                   # WorldManager, CityManager, TrafficSystem, WeatherSystem, SkyDome
│   ├── player/                  # PlayerController, CharacterAnimation
│   ├── vehicles/                # VehicleManager, VehiclePhysics, VehicleController, VehicleFactory
│   ├── physics/                 # HavokManager, CollisionSystem, VehicleSuspension
│   ├── missions/                # Mission base, Courier / Taxi / Race / Bank Job, markers
│   ├── police/                  # WantedLevel, PoliceSystem
│   ├── ai/                      # RoadGraph, DriverAI, PedestrianSystem
│   ├── audio/                   # AudioManager, EngineSound, SoundEffects
│   └── ui/                      # HUD, Minimap, TouchControls, Menu
├── android/app/src/main/
│   ├── java/com/agon/app/game/  # native shell: GameWebView, NativeBridge, GameHost (Compose)
│   └── assets/game/             # the bundled game (copied by `npm run android:sync`)
├── tools/                       # build script + procedural asset generator
├── .github/workflows/android.yml
├── package.json
└── tsconfig.json
```

## Build

```bash
npm install                 # Babylon.js, Havok, esbuild, TypeScript
npm run assets              # (optional) regenerate textures + sounds
npm run build               # bundle src/ -> game/game.js (+ Havok WASM, fonts)
npm run android:sync        # copy game/ into android/app/src/main/assets/game
npm run android:apk         # sync + ./gradlew assembleDebug (Gradle project at the repo root)
```

`npm run dev` serves `game/` on http://localhost:8080 for desktop testing.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Walk / drive | WASD or arrows | joystick / steering + pedals |
| Sprint | Shift | RUN |
| Jump / handbrake | Space | JUMP / P |
| Enter / exit vehicle | F or E | CAR / EXIT |
| Camera distance | C | CAM |
| Headlights | L | LIGHT |
| Horn | H | HORN |
| Flip the car | R | FLIP |
| Look around | mouse drag | drag the screen |
| Pause | Esc or P | pause button |

## Gameplay

* A 10×10-block city with downtown towers, midtown, residential suburbs, an industrial zone, a
  central park, an island beach and a day/night cycle with clear, cloudy, rain, storm and fog.
* Walk, sprint and jump; enter any car (parked, traffic or police) and drive it with a raycast
  suspension model on top of Havok rigid bodies.
* AI traffic follows the lane graph and the signals; pedestrians stroll the sidewalks.
* Four missions (Courier Run, Taxi Fare, Checkpoint Sprint, Bank Job), garages for repairs,
  a five-star wanted level with police pursuit, arrests, money and persistent saves.
* Adaptive graphics quality (low / medium / high) and a software-renderer fallback.

## Android integration

* `GameWebView` serves the bundled game from the APK assets through the virtual origin
  `https://turrini.local/` (so `fetch`, WebAssembly and WebGL work offline) and blocks all other
  network requests.
* `NativeBridge` (`window.TurriniNative`) persists the save game, triggers haptics and reports
  readiness; `window.turriniBridge` lets the shell pause/resume the game and handle the back
  button.
* The shell forces landscape, immersive full-screen and keeps the screen on.
