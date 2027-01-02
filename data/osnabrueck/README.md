# Reference-city package

The first pilot contains Neumarkt ↔ Westerberg, derived from two dated OpenStreetMap
API extracts. The data in `routes/` is © OpenStreetMap contributors and distributed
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
7. For each of six pilot routes, generate and verify a router response and associated OSM JSON, record data sources,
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
