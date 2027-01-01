# OsnaDrive – learn to drive in Osnabrück

Interactive 3D driving-lesson simulator on real Osnabrück streets.

## Start
Double-click `Start OsnaDrive.bat` (needs Python and an internet connection), or run `start.ps1`.
It opens http://127.0.0.1:8765.

## What it does
- Route planning anywhere in Osnabrück (search or click the map), plus practice routes.
- Reads real OpenStreetMap data along the route: traffic lights, STOP / give-way signs, zebra crossings,
  level crossings, roundabouts, bus stops, speed cameras and speed limits (incl. Tempo-30 zones, play streets).
- Works out right-before-left junctions (unsigned junctions of equal minor roads with a road on the right)
  and inferred give-way when joining a bigger road.
- Simulated traffic: cars ahead and behind (keeping distance), oncoming cars, cross traffic, pedestrians at
  zebra crossings, cyclists at right turns, traffic-light cycles (incl. red+yellow), closing level crossings.
- The learner car brakes, yields, indicates and explains every decision as first-person "driver thinks" text
  with the matching rule. Optional voice and quiz mode.
- Cameras: driver's seat (cockpit with steering wheel), chase, drone, top and free.

## Interface
- Map-first welcome screen and responsive route planner with descriptive practice-route cards.
- Navigation HUD with next manoeuvre, the current speed limit, distance remaining, elapsed simulation time and lesson progress.
- Compact driver-view speed-limit display, driving coach card and keyboard-accessible controls.
- While driving, press **Space** to pause or continue (when focus is not on another interactive control).

## Graphics
- MapLibre GL 5 map (OpenFreeMap vector tiles) with 3D buildings, asphalt roads at true width, sky and fog.
- Three.js custom layer: glTF cars with spinning/steering wheels, brake lights, indicators, glass with a driver inside,
  FAHRSCHULE roof sign, animated pedestrians and cyclists, soft sun shadows, environment reflections, filmic tone mapping.
- German street furniture in 3D: STOP / give-way / zebra / roundabout / Andreaskreuz / bus stop / speed-limit / Zone 30 /
  priority-road signs on poles, traffic lights on poles and mast arms, speed-camera columns.
- Road markings from OSM: stop lines, give-way lines, zebra stripes, pedestrian crossings at lights, lane and edge lines
  on main roads, red bike lanes. Parked cars from OSM parking tags, street trees from OSM tree positions.

## Assets (all CC0 / public domain)
- Cars: Quaternius "Cars Pack" (assets/qcars), Kenney "Car Kit" (assets/cars)
- People: Kenney "Blocky Characters" (assets/people); tree: Kenney "City Kit Suburban" (assets)

## Files
- js/three3d.js Three.js 3D scene (vehicles, people, signs, lights, trees)
- `js/data.js` routing (OSRM), road data (Overpass, cached in localStorage), search (Nominatim)
- `js/analyze.js` route model: segments, junctions, hazards, turns, speed profile
- `js/sim.js` traffic simulation and driver behaviour
- `js/render.js` MapLibre 3D map, vehicles, signs, lights, camera
- `js/content.js` signs, thoughts, rules, quiz
- `js/main.js` UI and main loop

## Limits
OSM data can be incomplete or outdated. Traffic is simulated, not live. Practice only: always follow the
real signs and your driving instructor.
