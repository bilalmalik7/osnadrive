# OsnaDrive — native Unity pilot

The desktop game is separate from the existing Vercel web demo. This is a **source-stage prototype**, not a released or certified driving exam. The native player has not yet been compiled or run in the current engineering environment.

## Open on a development computer

1. Install Unity Hub and Unity **6000.0.68f1** (Unity 6.0 LTS) or a compatible later 6.0 LTS patch. Install the desktop platform build support you intend to use. The project currently uses Unity's built-in renderer for a minimal dependency setup; the procedural materials also support URP shaders when a pipeline is configured. URP, post-processing, high-quality model assets and final graphics tuning remain separate milestones.
2. Clone / download the repository on branch `engineering/unity-pilot`. In Unity Hub select **Add > Add project from disk**, then choose the `unity/` directory, not the repository root.
3. Allow package resolution, asset import and script compilation to finish. In Unity's top menu choose **OsnaDrive > Validate Packaged Map**, then **OsnaDrive > Open Pilot Scene**. This creates a minimal scene when first run and registers it in the Build Settings. Press Play. The scene builds from the local map asset automatically; no live service, API key or internet-dependent mapping is needed once imported.
4. In the top menu select **OsnaDrive > Build > macOS**, **Windows** or **Linux** to create a desktop player in `unity/Builds/`. The target platform module must be installed. The build tool includes runtime material references to prevent common shader-stripping issues. Check the Unity Console before distributing any player.

Controls: W/S or up/down for acceleration/braking/reverse, A/D or left/right to steer, Space for braking, Q/E indicators, C changes view; hold Z/X for cockpit side glance. Follow in-game training instructions. Unity's legacy Input Manager is used; keep Active Input Handling on Input Manager (Old) or Both. This pilot uses keyboard input; controller/wheel support, full mirrors, and mobile controls are planned.

## What is real and what is simulated

- Neumarkt–Westerberg route: 3,117.58 m, 149 route points, 2,517 road polygons, 2,517 curb polygons, 2,719 path polygons, 830 LGLN LoD2 buildings and 124 OSM footprint-based fallback buildings. 31 mapped/inferred contextual hazards are included in the export. These are geometric/data counts, not a count of verified exam encounters.
- Road coverage comes from the existing licensed OSM route pack, including estimated buffers and partial lane information. Lane guide dashes are derived from unambiguous topology, not a survey of exact paint. Paths retain their mapped/estimated distinction.
- Real building surfaces use LGLN LoD2 geometry. Missing footprints are extruded at estimated heights; glazing, materials, sky and other visual detail are original procedural styling. Missing official buildings are not implied to be surveyed.
- **No verified road-deck elevation.** All playable road surfaces are on one flat collision deck, and the surroundings are leveled; no claim about real grades, curb collision or bridge/tunnel geometry. Building collisions, wheel suspension and vehicle dynamics use engine physics; calibration remains untested.
- Traffic and signal phases are simulated scenarios, not live traffic data, exact real timing or a survey of lawful turning paths. Mock score is learning feedback, not official driving-test certification. Do not rely on the app for real-world navigation or manoeuvre advice.

## Dataset regeneration and tests

From repository root:

```sh
node scripts/export-engine-scene.mjs neumarkt-westerberg /tmp/osnadrive-scene.json
node scripts/export-unity-pilot.mjs /tmp/osnadrive-scene.json unity/Assets/Resources/OsnaDrive/Pilot
node --test tests/unity-pilot.test.mjs
python3 -B scripts/audit-unity-world.py
```

The generated binary parts are a single gzip-compressed JSON DTO split into numbered Unity TextAssets. The runtime verifies part order, decompression and required schema fields. Test verifies decompressed content against the canonical source export, geometry vectors, mapped lane topology and source provenance. The centimetre representation is storage precision only, not a claim of positional accuracy.

OpenStreetMap contributors, ODbL 1.0: https://www.openstreetmap.org/copyright  
LGLN 3D-Gebäudemodell LoD2, CC BY 4.0, data modified: https://ni-lgln-opengeodata.hub.arcgis.com/datasets/f5d8dace5aa6479f95147bee4f80a276/about  
Full source snapshots and URLs are carried in the existing route pack and in the Unity DTO. See `data/osnabrueck/README.md`.

## Release gates — before real users

- [ ] Unity Editor import + clean C# compile, no missing shader/asset warnings.
- [ ] Desktop executable build and smoke test on actual named test hardware.
- [ ] Check spawn wheels and static ride height; acceleration/braking envelopes, reverse, uphill behaviour only after verified grades; repeat after reset.
- [ ] Drive complete route; compare junctions, signs, crossings, lane directions and building position against licensed current data and local field review.
- [ ] Observe traffic and cyclist scenarios from both cockpit and chase view, verify conflict timing, collision and score event behavior.
- [ ] Profile frame time and memory; target 60 fps at 1080p on a specified reference PC, with stable fixed physics timing. No performance claim until measured.
- [ ] Instructor review for German rule scenarios, translated instructional copy, no false pass/fail guarantees.
- [ ] Verify map coverage, collision data, legal road access and streaming before broader city free-roam.

After the pilot is verified, expand to the full city via independent road graph and tiled mesh data, then other German cities using a country-specific rules/scenario layer. Keep the web demo as a separate entry point; no change to production Vercel deployment from this branch.
