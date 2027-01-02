# Reference-city package

The first pilot contains Neumarkt ↔ Westerberg, derived from two dated OpenStreetMap
API extracts. The extended central pilot adds Hauptbahnhof ↔ Dom and Altstadt ↔ Wüste
from four merged central extracts. Regional routes extend the pilot to Rosenplatz ↔ Schinkel,
Hauptbahnhof ↔ Nahne and Eversburg ↔ Hafen. All six corridors are available in both
directions; these 12 mapped route packs are not whole-city lane surveys. The data in `routes/` is © OpenStreetMap contributors and distributed
under ODbL 1.0: https://www.openstreetmap.org/copyright and
https://opendatacommons.org/licenses/odbl/1-0/. The code is separate. The original source
URLs and merged input SHA-256 are in the manifest and bundles.
The app will prefer a versioned same-origin route bundle for an exact route when available,
falling back to the existing public routing service when unavailable. No route is fabricated.

## Data preparation (zero-cost pilot)

1. Download the authorized Geofabrik Niedersachsen OSM PBF as a dated snapshot (ODbL):
   https://download.geofabrik.de/europe/germany/niedersachsen/index.html
   Clip the city's bounding region with osmium, then use a local OSRM/Valhalla container for car routing and OSM corridor extraction.
   Preserve required database attribution and share-alike. Keep third-party layers separate.
2. Obtain DGM1 from the LGLN official OpenGeoData download area (CC BY 4.0).
   Use the official data download rather than scraping a restricted interactive viewer.
   https://lgln-geodaten.niedersachsen.de/startseite/geodaten_karten/3d_geobasisdaten/dgm/digitale-gelaendemodelle-dgm-143150.html
   Transform WGS84 positions to ETRS89/UTM32N; preserve DHHN2016 vertical datum and units.
   Bare-earth terrain is NOT the road deck for bridges or tunnels.
3. Get LoD2 buildings from the explicit OpenGeoData download: verify dataset terms and provenance.
   https://lgln-geodaten.niedersachsen.de/startseite/vertrieb_support/geodaten_marktplatz/opengeodata/-220509.html
4. Municipal traffic signal catalogue: one point per crossing or junction, NOT real controller timings.
   https://www.geoportal.de/info/32924787-e4ec-422e-83f8-3858a080e8e7
   Verify each distribution endpoint's rights and actual traffic-sign locations.
5. The photorealistic 3D city mesh is a separate opportunity, subject to commercial licence.
   https://geo.osnabrueck.de/osnabrueckin3d/ – public viewing is not permission to redistribute.
6. Build a canonical local metric lane graph (ASAM OpenDRIVE-compatible) and road deck/colliders independently of visual scenery.
7. For each of six pilot corridors in both directions, generate and verify a router response and associated OSM JSON, record data sources,
   source snapshot dates, licence and attribution, then add a route entry below. Unknown rules remain unscored.

## Format

Manifest: `{"schema":1,"city":"osnabrueck","version":"YYYY-MM-DD-r1","routes":[{"id":"neumarkt-westerberg","from":[52.2727,8.0449],"to":[52.2838,8.023]}]}`

Each `routes/<id>.json` (or `.json.gz` for entries with `encoding: gzip`) contains:
- schema: 1
- id: matching manifest id
- routing: a valid OSRM-format car-route response
- osm: OSM corridor with elements (road ways and nodes)
- sources: each entry has name, HTTPS url, licence, attribution, retrieved (ISO date)
- optional QA metadata with actual field observations; no invented accuracy claims

Run `node scripts/validate-city-pack.mjs` to validate structure; add `--release` after the manifest path
to require at least twelve direction routes. Passing schema validation does not certify geometric correctness or rights.
A populated bundle must be reviewed prior to production publication.

## Pilot audit, 2027-01-02

See `scripts/import-osm-city.md` for reproducible import. Both directions complete in guided and assisted headless replay with no traffic (density 0). Geometry matched to OSM: 100% in both directions. Forward: 3117.6 m, explicit width 17.1%, explicit speed 99.6%, explicit lanes 66.9%. Reverse: 3087.8 m, explicit width 21.2%, explicit speed 100%, explicit lanes 65.9%. Forward endpoint snaps 19.5 m / 46.8 m; reverse 46.8 m / 39.3 m. The stricter street router excludes parking aisles and anonymous service roads. Two unsupported restriction relations remain in the extract; route legality, sign positions and traffic-signal phase plans need local review. No surveyed lane-center data, validated road-deck elevations or traffic volume data yet. Automated road matching is not a survey accuracy measurement.

`node scripts/audit-city-route.mjs` replays each bundle; it is not a device/browser test.

## Terrain and traffic integration (pilot update)

See `terrain/README.md` for the official LGLN 1 m DGM1 source, two geometry-bound elevation profiles and reproducibility. The planner displays a real ground-height graph, explicitly distinct from unverified lane/road deck elevation. The application does not derive vehicle grade or vertical placement from bare earth. Cross-section rendering and lane placement share cycle reserves; complex lane-specific restrictions and measured-width constraints remain to be independently reviewed. `tests/road-alignment.test.mjs` verifies wheel positions on generated asphalt and detects large one-step lateral jumps; `tests/traffic-interactions.test.mjs` runs deterministic busy-traffic scenarios and signal/spacing checks. These are simulation consistency tests, not road surveys or proof of general collision-free traffic.

## LGLN LoD2 buildings

The same pilot route uses the adapted, locally bundled roof and wall surfaces
described in `buildings/README.md`. The official source tiles, licence, required
2027 attribution, retrieval date and SHA-256 values are retained in the bundle.
When available, the renderer uses the 3D surfaces and checks their actual
triangles before showing a contextual quiz target; if the sightline is blocked
or cannot be verified, that quiz is skipped. Bare-earth and road-deck heights
remain unapplied. Automated geometry checks do not replace browser visual QA.


## Regional source for full-city expansion (2027-01-02)

BBBike publishes a free, already-prepared OpenStreetMap region for Osnabrück:
https://download.bbbike.org/osm/bbbike/Osnabrueck/. The authorized downloadable
OSM XML gzip file (50.1 MiB) was retrieved on 2027-01-02; the provider's listing
reported the file was last updated 2026-12-27 03:45:50 UTC. Its regional extent
is 52.07–52.43° N and 7.82–8.32° E (far wider than the municipal area). The
provider checksum `150595f7fe121af8b0aa713ef95012fa` (MD5) matched the download;
SHA-256 `9c3a0863027850f41717e79eb279fc6e6f6135f6cbbd8f4b28bf3a0e74c1f2b0`.
Download URL: https://download.bbbike.org/osm/bbbike/Osnabrueck/Osnabrueck.osm.gz.
ODbL attribution: © OpenStreetMap contributors; extract provider BBBike.org.
This full source is not committed (raw XML contains contributor metadata and is
not needed by the browser). Derived route files contain map geometry/tags, not
editor metadata, and include source/license provenance.

For arbitrary-point city driving, next build a versioned, bounded, compressed
routable graph and spatially indexed map-context tiles from this regional extract.
Keep roads, legal directed access/turn restrictions, and scene layers joined by
original OSM IDs. Store separate terrain, official buildings, and road-deck
layers with their own licences. Snap only to reachable legal car-road graph
nodes, request nearby tiles in chunks, and validate arbitrary-origin routes
before enabling training. Current curated routes do not implement free roam or
citywide legal manoeuvre coverage; live arbitrary-route fallback is not the same
as locally verified realism. No bulk requests to public map editing APIs are
needed to expand from this source.

### Twelve-direction corridor audit

The preserved two pilot and four central route bundles, plus six newly generated
regional route bundles, were all validated using `node scripts/validate-city-pack.mjs
data/osnabrueck/manifest.json --release`. All 24 density-zero runs (guided and
assisted) completed using `node scripts/audit-city-route.mjs`; all 12 normal-density
seeded assisted runs passed `node --test tests/central-pilot.test.mjs` as well.
All route geometries match OSM road ways structurally, **not** to survey accuracy.
Distance-weighted source coverage is shown below; lane width fallback is inferred
and cannot certify a real road's exact lane geometry.

| Direction | Distance (m) | Explicit road width | Explicit lane count | Explicit speed |
|---|---:|---:|---:|---:|
| neumarkt-westerberg | 3117.6 | 17.1% | 66.9% | 99.6% |
| westerberg-neumarkt | 3087.8 | 21.2% | 65.9% | 100.0% |
| hbf-dom | 2551.7 | 6.2% | 82.3% | 100.0% |
| dom-hbf | 2535.6 | 6.3% | 82.7% | 100.0% |
| altstadt-wueste | 2776.4 | 37.4% | 47.7% | 95.7% |
| wueste-altstadt | 2740.1 | 35.8% | 47.0% | 97.8% |
| rosenplatz-schinkel | 3263.1 | 0.0% | 63.0% | 100.0% |
| schinkel-rosenplatz | 3243.8 | 0.0% | 63.9% | 100.0% |
| hbf-nahne | 5222.7 | 0.0% | 99.4% | 82.2% |
| nahne-hbf | 3271.6 | 0.0% | 99.0% | 100.0% |
| eversburg-hafen | 3818.5 | 4.5% | 89.2% | 100.0% |
| hafen-eversburg | 4120.9 | 5.9% | 89.7% | 100.0% |

Endpoint snaps are approximately 8.5–46.8 m. The existing regional import
reported 9 unsupported turn restriction relations; the two source extracts
used by the central pilot reported 2. Conservative blocking covers known
associated approaches, but this count is not a municipal completeness measure.
There is no assertion of actual traffic volumes, dynamic signal phases,
verified lane widths, road-deck elevations, or live street construction.
The provider's regional download may be a few days older than the central OSM
API snapshots, so source metadata is retained per route rather than replacing
newer central data. The official LGLN building/terrain pilot remains independent.

### Measured citywide storage feasibility (prototype only)

From the same regional extract, OSM relation 62631 version 56 provides the
municipal bounding box (52.2185828–52.3374348° N, 7.9297098–8.1806602° E).
A prototype bounding rectangle plus 1 km buffer yields 320 one-kilometre bins
for context, 98,418 unique ways, and ~8.13 MiB compressed context (median 15 KiB,
maximum 225 KiB per bin). A compact directed road graph contains 47,099 original
OSM nodes, 90,683 directed edges and 323 relevant restriction relations, estimated
at 1.41 MiB gzip. This is measured storage feasibility, not validated legal
routing; these prototype files are not deployed. A worker-based restriction-aware
route solver and selective tile loading with cross-boundary deduplication are
needed to make this genuinely arbitrary-point city driving. Total ~9.54 MiB does
not include terrain, LoD2, source XML, or runtime caches.
