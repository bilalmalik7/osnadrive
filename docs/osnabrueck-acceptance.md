# OsnaDrive — Osnabrück release acceptance

**Status:** QA gate proposal, not a certificate and not an audit of every Osnabrück street.  
**Scope:** Osnabrück first. Retain the current public version as a beta. No expansion or paid-data commitment until a representative, independently verified city benchmark meets the gates below.

## 1. Why the current beta is not a production driving simulator

| Priority | Risk or defect | Evidence and release requirement |
|---|---|---|
| P0 | A vehicle can remain stationary despite assisted drive | A repeatable 400 m synthetic STOP-and-signal route exposed two deadlocks: the cleared STOP still imposed a zero-speed cap, and a 0.4 m/s cruise deadband could strand the car before arrival. Fix in controller and keep deterministic full-trip regression. |
| P0 | An exam can be impossible | The mock exam requires at least two successful checks; an accepted 40 m route has zero. Validate exercise availability before starting, display a reason and suggest a different route. |
| P0 | Wrong score for a direction-specific speed limit | A backward-only mapped restriction was incorrectly classified as verified when driving forward. Require direction-specific provenance; unknown rules must not become real-world penalties. |
| P0 | Road-coverage percentage can mislead | Two short matched 1 m segments and one 300 m unmatched segment previously read as 67% matched; the true length-based coverage of the fixture is under 1%. Calculate confidence and explicit-width coverage by distance. |
| P0 | Stale routes and map updates | Planning another route while delayed requests are resolving, or after a failed route, can leave an inconsistent selection/map/model. Use route revision IDs or cancellation and prevent driving an outdated route. |
| P0 | Hidden visual hazards | 3D loading removes fallback signs; runtime 3D errors and scenery occlusion can leave a moving simulation without visible, readable control signs. Always preserve a HUD/2D fallback for every scored hazard and car. |
| P1 | Inferred rules mistaken for observed roads | Highway rank, right-arm geometry, sidewalk crossings, estimated lane width, and generated traffic phases are not surveyed control signs. Record an explicit source/quality class and distinguish synthetic exam exercises. No confirmed-map claim from heuristics alone. |
| P1 | Camera and physics are route-assisted | The existing model is a predominantly 1D road-following model with lateral offset and automatic changes in heading, not a full vehicle with real tire-road interactions, cross-road steering, grade, suspension, or physical collision resolution. Validate a new vehicle solver independently before integrating it. |
| P1 | GPU and network dependency | The client requires map services, a remote map library/CDN, WebGL and 3D assets; public route/road-detail servers lack a guaranteed application SLA. Have a reliable city dataset and local/hosted assets, explicit timeouts, reduced graphics and recovery. |
| P1 | Exam rules and user feedback | Current scores are product-specific mock scores, not an official exam. Real instructor review is required; any unverified or fictional rule must be labelled and any official-certification claim prohibited. |

## 2. Run the independent automated suite

In the repo root, on modern Node:

```sh
node --test tests/*.test.mjs
for f in js/*.js; do node --check "$f" || exit 1; done
```

The independent `tests/launch-regression.test.mjs` uses constructed metric routes near Osnabrück coordinates. The fixtures are synthetic and cannot establish the accuracy of real Osnabrück junctions. It checks directional speed limits, distance-weighted coverage, impossible-exam rejection, positive exam eligibility and full assisted STOP/signal/arrival behavior.

Add tests (and replay files) when each bug is found. Do not silently skip a known failure in the release gate. For a test to count as resolved, capture prior failure, commit with fix, and green post-fix run.

### Next automation deliverables

- Bundle pinned application dependencies; CI runs syntax/unit suite on every PR, then serves preview and executes browser tests against deterministic map/API fixtures. No dependency on public OSM/OSRM uptime in unit or blocking smoke checks.
- Track route input, selected dataset version, simulator version, event timeline, seeded traffic RNG, vehicle state, app console errors and screenshots for failures. Avoid recording real user addresses or personally identifiable telemetry without explicit consent.
- Replay every pre-release route with a fixed seed and input sequence; physics test validates solver under 16 ms, 33 ms and fixed-substep update rates. Repeat representative routes with at least five traffic seeds.
- Separate a daily low-volume, read-only production smoke which verifies the deployed route opens and a short drive progresses; do not hammer public mapping services. Use a configured licensed test dataset or cached fixture for frequent checks.

## 3. Osnabrück golden route matrix

Use existing preset endpoints as an initial test matrix; captions describe test intent rather than verified road inventory. Record actual legal drivable start/end points, route version, full geometry and a route checksum when curated. Verify exact junctions independently with dated, licensed data and/or reviewer-approved observations.

| ID | Route | Test intent |
|---|---|---|
| OS-01 | Neumarkt ↔ Westerberg | Mandatory regression: first drive starts, car remains visible and on correct road through every bend and campus arrival. Exercise both directions. |
| OS-02 | Hauptbahnhof ↔ Dom | Urban geometry and signal visibility; distinguish pedestrian areas and actual drivable road access. |
| OS-03 | Altstadt ↔ Wüste | Narrow streets, turn geometry, correctly mapped direction-specific limits, junction visibility. |
| OS-04 | Rosenplatz ↔ Schinkel | Residential crossings and junction behavior; test right/left turns in separate trips. |
| OS-05 | Hauptbahnhof ↔ Nahne | Longer corridor, grade changes, faster segments where verified, safe speed boundaries. |
| OS-06 | Eversburg ↔ Hafen | Wider road layouts and maneuver continuity; traffic mixes and lane transitions. |
| OS-07 | Curated multi-level crossing/bridge | Select only after ground-truth audit. Verify correct road level, elevation, no pass-through, no merging of stacked lanes. |
| OS-08 | Curated parking/reversing area | Select a verified suitable area; add only after actual steering, reverse and collision handling are available. |

For OS-01 through OS-06: cover both directions, all three current modes, desktop + mobile controls, route start and destination, camera switch, pause, resumable state and completion. This is 36 full direction/mode runs before device repetitions. Start with OS-01 as the development gate, not a promise that every other city route is accurate.

## 4. Measurable proposed acceptance gates

Treat these values as **quality targets** requiring benchmark agreement with engineer and examiner, not measured current performance.

| Gate | Measure | Proposed acceptance target |
|---|---|---|
| G0 route integrity | 12 golden direction-routes; 100+ synthetic topology fixtures; compare source geometry using layer-aware IDs | 0 disconnected paths, wrong direction, phantom junctions, route jumps, duplicated signs or non-drivable endpoint snaps |
| G1 curated city geometry | Survey/official or licensed reference per curated corridor; sample approximately every 5–10 m, include turns and intersections | At least 95% of sampled verified lane-center positions within 1 m horizontally; no mismatch >2 m in a scored maneuver; separate confidence for unknown samples |
| G2 vertical alignment | Grade/elevation/overpasses compared to trusted reference; examine wheel contacts frame-by-frame | Car contacts road; no visible hover, sinking or cross-layer teleport; target <0.1 m simulated contact error on flat reference segments |
| G3 traffic rules | Dated inventory of controls, speed limits, road directions, crossings and stop lines for every scored approach | 100% of scored **verified real-world** controls independently reviewed; nothing based solely on inference; synthetic exercises clearly distinct |
| G4 vehicle physics | Fixed-step replay: acceleration, braking, lane keeping, varying input frame rates, steering/turn radius, grade, surface grip, obstacle contacts | Finite states, no NaN, no unexplained teleport; calibrate braking/steering against agreed reference car test envelopes; replay result drift <1% on fixed-seed inputs |
| G5 reliability | Full controlled-corpus sessions | 100 successful automated/replay sessions (start, swap view, stop, resume, finish); zero crash, no frozen simulation, no stale routes or control latch |
| G6 visual performance | Actual profiling on named devices and browsers; use p95 frame time rather than anecdotal screenshot | Desktop target 60 fps, p95 frame ≤25 ms; mobile target 30 fps, p95 frame ≤40 ms with reduced graphics; no long stalls >1 s while driving |
| G7 resilient loading | Simulated 3D asset outage, failed or delayed map service, HTTP errors, off-network cached city data | Curated route eligible for practice opens without remote optional services; if blocked, clear bounded error and retry; no incorrect route displayed as current |
| G8 mock exam integrity | Correct/incorrect/partial replays for each type of exercise | Deterministic results, distinct learning vs mock exam, no duplicate deductions, no impossible passes, no real-world claim for fictional tests |
| G9 people testing | Independent Osnabrück local drivers and qualified local driving instructor reviews | At least 10 people complete reference task script; all critical issues fixed; instructor confirms content is a recognizable practice aid, not official certification |
| G10 launch governance | Legal/data license and attribution review, spend approval, privacy/telemetry, crash-monitoring and rollback runbook | Reviewed, documented and approved before switching from beta or charging users |

### Required evidence log

One row per run/route/commit:

`run_id, commit, deployment, mode, route_id, direction, dataset_version, reference_version, hardware, browser, traffic_seed, map_confidence, start_ms, end_ms, traveled_m, min/max_speed, completion, score, critical_error, screenshots_or_replay, verdict, reviewer`

Geometry samples must include source, reference sample coordinates and horizontal/vertical deviation. Use field observations only with lawful permission; avoid identifiable people or license plates (do not capture them in QA screenshots or reference materials).

## 5. Manual smoke procedure (repeat in production and preview)

1. Open a clean tab; record commit/deployment and browser/device. Start practising. Select Neumarkt → Westerberg; verify start/end and map path before starting. Never use an unsurveyed starting point as proof of route quality.
2. Start manual practice. Hold accelerator for 5 seconds; assert speed >0, route distance or next-turn remaining distance decreases, vehicle is visible over road, pointer and layout do not obstruct controls. Brake to zero; then restart safely.
3. Switch chase/driver/top/drone/free views, reselect chase. Verify ego remains visible (except intentionally hidden in driver view) and no projected road discontinuity. Resize and rotate mobile screen.
4. Engage assisted drive on a validated exercise route. At STOP assert sustained stationary stop in correct place, then resumes; repeat at traffic light until green with clear crossing. Confirm progress and no false deductions.
5. Interrupt by opening modal, pause, tab blur, switching app, releasing touch while moving. Vehicle must not retain stale accelerator/steering input. Resume deliberately. Verify overlapping keyboard and touch brake cancels assistance.
6. Plan reverse direction, change endpoints mid-loading, force route-service rejection, restore cached route. Confirm late responses cannot overwrite active map; no old route can drive under new endpoint labels.
7. Test both successful and early-exited mock exam. Verify incomplete score cannot pass, exam entry rejects impossible route, no coaching answer leakage, and fictional exercises clearly labelled. Exercise actual mapped and unknown-speed areas.
8. Complete whole route and compare timeline, scored events, stop markers, route length and final distance to expected replay. Capture screenshots at departure, midpoint, mapped hazard, slope/bridge and destination.
9. During a controlled outage, block 3D files and fail detailed map fetch. Verify readable signs and vehicle fallback, stable scoring and explicit reduced-detail badge; no permanent spinner.
10. On actual desktop Chrome/Edge and Firefox, desktop Safari if available, Android Chrome and iOS Safari, repeat safe start/stop/resize and route completion. Device names, GPU and frame statistics are part of the evidence. Emulator alone is not device coverage.

## 6. Release process

- **Stage A: internal test** — OS-01 reliable complete trip with controllable verified camera and correct basic geometry; close P0 safety and stale-state bugs.
- **Stage B: local beta** — all six audited golden routes, two directions, realistic physics and locally validated traffic controls. Add more routes only after checking coverage and limitations. Recruit local instructor and independent drivers.
- **Stage C: Osnabrück launch** — all quality gates documented as met, viable data/service cost, licensing review, privacy/reliability monitoring and safe rollback. Market as training aid only.
- **Stage D: Germany** — new-city benchmark, data pipeline and rule profile verified for each launch area, no assumption that success in Osnabrück proves national or global quality. Country expansion requires localized jurisdiction content, road conventions, language, and replicated QA gates.

**Rollback:** If production smoke fails, retain last verified release. Report what failed, issue ID and reproducible evidence, fix in a branch and redeploy only after gates pass. Do not claim completion from a partial route, unit test count or isolated attractive screenshot.
