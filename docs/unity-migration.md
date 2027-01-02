# OsnaDrive: Unity migration decision

Decision: Unity 6 + C# + URP, desktop Windows/macOS reference game first, then native Android/iOS with scaled quality. Preserve existing static web app and Vercel deployment as accessible demo and future learning/account portal. Evaluate a reduced browser Unity build only after memory and GPU benchmarking; do not make high-end cloud streaming a dependency of the €0 pilot.

## Why move
The existing client demonstrates mapped routes, traffic rules, assessment and UI, but vehicle position remains route-constrained, map tiles are not collision surfaces, and browser renderer dependencies can fail. A game engine offers native rigid-body, wheel-contact and suspension simulation, local meshes, lighting, animation, audio, input abstraction, and asset streaming. It does **not** solve geographic data accuracy by itself. Unreal may be considered later for PC-only high-end visuals, but its streamed browser delivery adds compute requirements. No licence purchase or paid infrastructure approved.

## Preserve and port
- Keep `data/osnabrueck` ODbL route and CC BY LGLN sources; retain per-layer attribution and snapshots. Do not copy proprietary mapping imagery, commercial meshes, traffic recordings or game assets without suitable rights.
- `node scripts/export-engine-scene.mjs neumarkt-westerberg /tmp/scene.json` exports versioned local metre-based scene data with X east, Y up, Z north: road polygons, curb/path data, lane topology, source confidence, controls and route, LoD2 surfaces plus nonoverlapping OSM footprints. Road deck remains explicitly unverified at Y=0. No need to re-download map API data for these routes. The export is tested in Node, not compiled in a Unity project.
- Port rule/scoring fixtures and deterministic scenarios to C# as independent systems; keep simulation-only and real-data confidence labels. Do not carry JavaScript render dependencies into the Unity engine.
- Firmware or physical input: keyboard, controller, steering wheel with pedal calibration, then touch.

## First playable vertical slice
1. Install Unity Editor 6 LTS with target platform, use Git LFS only for large authorised assets, set up reproducible builds. Create a 500–800m piece of the Neumarkt–Westerberg route and a single verified junction, import metric road meshes and colliders, official/fallback buildings, partial mapped lane evidence. Build a realistic car with four wheel colliders, rigid body and calibrated mass/suspension/traction. Use placeholder original assets until licence-cleared quality models are ready.
2. Add independent steering (not path snap), reverse, brake, signals, an optical mirror rendering implementation and shoulder view. Check collision and wheel contacts on a flat calibration course before applying road deck / DGM data. No terrain-derived road height at bridges/tunnels.
3. Add deterministic pedestrians, bicycle and vehicle agents tied to mapped geometry; traffic signal phase cycle explicitly simulated. Real scene based questions pause only when an actor, signal and conflict are visible. Add instructional mode and clearly labelled mock assessment with reviewable event log.
4. Check 60 FPS target on named desktop hardware, lower mobile target and visual/collider correctness. Verify fixed timestep replay, ground contact, realistic stopping/turning envelopes against agreed reference car, no camera jumps. Field-review every examined manoeuvre with a local instructor. See acceptance gates in `osnabrueck-acceptance.md`.
5. Scale to city boundary via local road graph + context tiles (measured ~9.54 MiB excluding elevation/buildings). Import and stream official DGM/LoD2 tiles as licensed separate layers; assess road-deck across bridges separately. Port 12 known route directions and add arbitrary legal destination/free-roam only after restriction-aware routing and review.

## Release phases
Prototype → Osnabrück closed alpha → driving school review → Osnabrück public beta → Germany country pack → distinct international country packs. Browser portal remains accessible throughout. No production switch until the new engine runs, is tested and receives user review. Do not market as an official examination or guaranteed driving competence.

## Current execution limit
The current engineering environment does not have a Unity Editor installation or .NET compiler. The data export and its Node regression are an actual initial migration deliverable; an executable Unity game has not been built or tested. Win/macOS platform build and real graphics validation require an installed Unity environment. No software installation or paid subscriptions have been initiated.

## Native pilot source implementation

The separate `unity/` directory now contains a Unity 6 project, deterministic local scene importer, runtime world mesh generator, learner vehicle and training components, and editor build menus. The pilot packages the entire 3.1 km route instead of truncating at 800 m. For first launch, regeneration and acceptance gates see `unity/README.md`. This remains pre-compile/pre-playtest source: the Unity Editor is unavailable in the current environment. The initial renderer is built-in (URP-compatible material selection), not an already configured URP pipeline. No native binary or production deployment is claimed.

## URP graphics milestone
The native branch now pins URP 17.0.4 and includes editor-generated High and Balanced URP assets, integrated daylight post-processing, PBR procedural surfaces, optional local reflections and cockpit mirrors. This is the configured source upgrade; actual asset generation, C# compilation, visual performance, and mirror calibration require Unity Editor. See the updated unity/README.md.
