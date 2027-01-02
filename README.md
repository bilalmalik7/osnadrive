# OsnaDrive – learn to drive in Osnabrück

Interactive, route-assisted 3D driving practice on mapped streets. Osnabrück is the starting city; German address searches support other cities too.

## Native Unity game pilot
The `unity/` directory contains the separate Unity 6 source-stage driving game for the complete Neumarkt–Westerberg route. See [Unity setup, controls and release gates](unity/README.md). The web version below remains available; this branch is not a native player release.

## Start
Double-click `Start OsnaDrive.bat` (needs Python and an internet connection), or run `start.ps1`.
It opens http://127.0.0.1:8765.

## What it does
- Route planning between verified German places (explicit address + city search, or map click), with twelve self-hosted Osnabrück route directions across six corridors. Routes are limited to 12 km for the beta.
- Reads real OpenStreetMap data along the route: traffic lights, STOP / give-way signs, zebra crossings,
  level crossings, roundabouts, bus stops, speed cameras and speed limits (incl. Tempo-30 zones, play streets).
- Works out right-before-left junctions (unsigned junctions of equal minor roads with a road on the right)
  and inferred give-way when joining a bigger road.
- Simulated traffic: cars ahead and behind (keeping distance), oncoming cars, cross traffic, pedestrians at
  mapped zebra crossings, cyclists at right turns, traffic-light cycles (incl. red+yellow), closing level crossings.
- A smaller, explicitly simulated child actor is enabled only for a mapped zebra crossing within 100 m of a
  mapped school/kindergarten; the 100 m association is a simulator heuristic, not a traffic-law boundary.
  German child-warning signs are shown only for an explicit mapped sign node containing the exact `DE:136` code.
- Child-specific coaching and quiz prompts require that child to be active at that exact mapped crossing.
- The learner car brakes, yields, indicates and explains every decision as first-person "driver thinks" text
  with the matching rule. Optional voice and quiz mode.
- Cameras: driver's seat (cockpit with steering wheel), chase, drone, top and free.

## Play
Choose **Drive yourself** or **Guided lesson** in the planner, plan a route, then press Drive.
- **W / Up arrow:** accelerate; **S / Down arrow:** brake.
- **A / D or Left / Right:** adjust position within the route corridor. Curves and junction turns are route-assisted, not free-roaming.
- **Q / E:** toggle left/right indicator. **1 / 2:** left/right rear observation view; **3 / 4:** left/right shoulder view. **Space:** pause/resume. Observation views approximate looking around; they are not optical mirrors.
- On-screen pedals, steering and indicator buttons work on touch screens too.
- Score starts at 100; practice errors deduct points (speeding, red lights, missed stops, yielding, indicators, lane and emergency-assist events). Successful checks are counted separately. Exit during a drive for a summary.
- Score uses simulated traffic and mapped/estimated road rules, **not an official test result**. Unmapped speed limits are labelled estimated and not penalized as verified limits.

## Road model
The detailed practice corridor uses geographic polygons, actual OSM way geometry and tagged road widths/lane counts where available. Missing widths are estimated. The vehicle follows the same route corridor; smooth corner poses prevent abrupt lateral jumps. Road-match and measured-width coverage are visible in the route summary. Junction cross traffic follows mapped side-road geometry where available. Nearby building footprints are fetched separately from OSM when a small corridor is available; failures never block playback. The Neumarkt–Westerberg reference pack also includes attributed LGLN LoD2 wall and roof surfaces, used when the 3D renderer is available; road-deck height is not inferred from the building or terrain model. If detailed road data is unavailable, the route-only fallback warns the player and skips unmapped speed checks; mapped height/levels are used when present, otherwise building height is estimated. Driver view looks farther along the road; the chase camera shows more of the street scene. The map is still a flat world; bridge and tunnel elevation, exact lane topology, physical collisions and free-roaming turns are not surveyed or fully simulated.

## Interface
- Map-first welcome screen and responsive route planner with descriptive practice-route cards.
- Navigation HUD with next manoeuvre, the current speed limit, distance remaining, elapsed simulation time and lesson progress.
- Compact driver-view speed-limit display, driving coach card and keyboard-accessible controls.
- While driving, press **Space** to pause or continue (when focus is not on another interactive control).

## Graphics
- MapLibre GL 5 map (OpenFreeMap vector tiles) with 3D buildings, asphalt roads at mapped or estimated metric widths, sky and fog.
- Three.js custom layer: glTF cars with spinning/steering wheels, brake lights, indicators, glass with a driver inside,
  FAHRSCHULE roof sign, animated pedestrians and cyclists, soft sun shadows, environment reflections, filmic tone mapping.
- German street furniture in 3D: STOP / give-way / zebra / children-warning (DE:136) / roundabout / Andreaskreuz /
  bus stop / speed-limit / Zone 30 / priority-road signs on poles, traffic lights on poles and mast arms, speed-camera columns.
- Road markings from OSM: stop lines, give-way lines, zebra stripes, pedestrian crossings at lights, lane and edge lines
  on main roads, and bike lanes with colour only where mapped. Parked cars from OSM parking tags, street trees from OSM tree positions.

The current Osnabrück pilot packs do not contain a qualifying school-adjacent zebra crossing or a mapped
`DE:136` sign node, so ordinary route practice will not show that mapped child scenario or sign until those
local OSM records are present. Mock exams may add a clearly labeled child-crossing exercise at an existing
mapped zebra; it is a simulation, not a claim about a real school location. No sign or crossing is inferred
from school proximity alone.

## Assets (all CC0 / public domain)
- Cars: Quaternius "Cars Pack" (assets/qcars), Kenney "Car Kit" (assets/cars)
- People: Kenney "Blocky Characters" (assets/people); tree: Kenney "City Kit Suburban" (assets)

## Files
- js/three3d.js Three.js 3D scene (vehicles, people, signs, lights, trees)
- `js/lod2.js` LGLN building-pack validation and quiz sightline geometry
- `js/data.js` routing (OSRM), road data (Overpass, cached in localStorage), search (Nominatim)
- `js/analyze.js` route model: segments, junctions, hazards, turns, speed profile
- `js/sim.js` traffic simulation and driver behaviour
- `js/render.js` MapLibre 3D map, vehicles, signs, lights, camera
- `js/content.js` signs, thoughts, rules, quiz
- `js/main.js` UI and main loop

## Automated checks
Run `node --test tests/*.test.mjs` (Node 22+). Tests cover metric widths, route continuity, steering, braking, manual/guided simulation and score deductions.

## Global launch checklist
- Replace the public demo OSRM/Overpass/Nominatim services with appropriately provisioned, policy-compliant providers or self-hosted services; add server-side caching and rate limiting.
- Validate road/lane geometry against independently verified samples including complex junctions, bridges, tunnels, elevation and left-hand traffic.
- Introduce country-specific rules and traffic-side configuration before scoring outside Germany.
- Add WebGL device testing, physics/collision and accessibility testing, localization, and a privacy review. The current version uses a German rule set only.

## Limits
OSM data can be incomplete or outdated. Traffic is simulated, not live. Practice only: always follow the
real signs and your driving instructor.

## Driving school update
- The real OSRM route becomes playable immediately; optional detailed OSM road tags load in the background. Starting a lesson freezes that model so live data cannot jump the car.
- Chase view is now road-focused, with a shallower angle and low-detail building extrusions hidden. Vehicle rendering falls back to simple extrusions and a map-aligned marker if the 3D scene fails.
- **Assisted drive** is a one-click instructor-assisted throttle in practice mode; braking cancels it. Manual W/S, A/D and Q/E remain available.
- **Mock driving exam** removes instructor answers, adds explicitly fictional STOP and signal exercises when missing, and applies a simulated 30 km/h rule on unmapped segments. Results require route completion, 85 points, at least two successful checks and no serious violation. This is not a certified German driving exam.
- Public routing and OSM servers can be unavailable; a successful route is cached locally for one day. The simulator still needs professional map infrastructure, survey-level lane and elevation data, and unrestricted steering/collision physics before a high-fidelity global launch.

Tests: `node --test tests/*.test.mjs`.

## Reference-city engineering (review branch)
The next release prioritizes Osnabrück rather than a global launch claim. See
`docs/osnabrueck-acceptance.md` and GitHub issue #3 for measurable acceptance gates.
- SI-unit longitudinal vehicle physics with configurable grip, power, braking,
  drag and grade, with shared longitudinal/lateral tire grip. Mapped route curvature now informs the manual force model. The bicycle steering solver is tested separately; route mode
  still constrains lateral position. Actual surveyed slope and collision mesh remain open.
- Visible-scene quiz checks wait for eligible actors and live signal states.
  Right-turn cyclists use a mapped straight-through continuation; a signal
  bicycle waits on a tagged cycle lane and releases on green.
- Quizzes highlight their target, pause without hiding the street, and skip
  fabricated or missing contexts. Mapped lane counts and paths are rendered
  when tagged; lane widths and untagged markings remain estimates.
- Initial city-pack loader, provenance schema, validator and import instructions:
  `data/osnabrueck/README.md`. The registry contains 12 directional route bundles
  across the six corridors; a licensed regional OSM source is available for further city expansion.
- Fix assisted STOP/arrival deadlocks, directional speed rules and distance-weighted
  map matching. Inferred rules are coach-only; infeasible mock exams are blocked.
- Run `node --test tests/*.test.mjs`, `node scripts/validate-city-pack.mjs`,
  and review independently on desktop/mobile before promotion.

## City realism preview
- Local route packages now cover Neumarkt–Westerberg, Hauptbahnhof–Dom, Altstadt–Wüste, Rosenplatz–Schinkel, Hauptbahnhof–Nahne and Eversburg–Hafen in both directions. Each matches actual OSM geometry and completes a seeded normal-traffic assisted replay.
- Lane arrays are direction-aware; compatible turn slots and mapped dedicated bus/cycle reservations inform the learner lane. Ambiguous arrays do not establish lane-specific rules. Width and paint remain approximate where not mapped.
- The driver-view camera approximates a passenger-car eye height; observation controls look sideways or rearward, and checks are scored as simulated practice tasks. Visual vehicle footprints align with simulation vehicle dimensions.
- Geographic coverage is not the same as survey coverage. Only the original two directions currently include official DGM1 terrain and LoD2 building bundles; no road-deck height is applied. Arbitrary custom routes use live public routing and data when available.
