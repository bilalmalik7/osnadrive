# Osnabrück pilot bare-earth terrain profiles

The two profiles in this folder are sampled from actual official **LGLN Digitales Geländemodell 1 m (DGM1)** COGs, not from generated elevations.

Attribution: **LGLN (2027), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)**. Adapted by OsnaDrive: WGS84 route projection, terrain-height interpolation and slope estimation. Survey/acquisition date is 2023-06-04; 2027 is the data access year (2027-01-02), not the survey year.

- [Official product and metadata](https://lgln-geodaten.niedersachsen.de/startseite/geodaten_karten/3d_geobasisdaten/dgm/digitale-gelandemodelle-dgm-143150.html)
- [Official STAC collection](https://dgm.stac.lgln.niedersachsen.de/collections/dgm1)
- [Exact pilot STAC bounding-box query](https://dgm.stac.lgln.niedersachsen.de/collections/dgm1/items?bbox=8.0234,52.2717,8.0462,52.2878&limit=30)
- [Official catalogue licensing information](https://www.distributions.informationgrid.eu/trefferanzeige?docuuid=f4e93c04-4ac2-4496-ac90-c3aa5ffea9eb&maintain=Niedersachsen&q=name&service_type=service_type_download)

`source-items.json` contains the four selected STAC items, including their publisher COG and accompanying XML asset URLs. The bounding-box query returned two epochs; we selected the newest acquisition listed, 2023-06-04, and only the four UTM 1 km tiles intersecting the two pilot geometries. The raw images are not distributed in this repository. For reproducibility, download the four selected COGs and XML sidecars (same basename) to a local folder through the recorded official asset URLs. The profiles store SHA-256 digests of all tiles and sidecars.

Each COG is 1,000 × 1,000 Float32 pixels, 1 m resolution, LZW compression, EPSG:25832 horizontal, and NoData -9999. The corresponding publisher XML confirms the vertical datum `DE_DHHN2016_NH` (DHHN2016 normal height), lot L2301, acquisition date 2023-06-04 and reported accuracy field 0.3 m. Height units are metres per publisher product documentation. The dataset describes the terrain surface, not a surveyed road deck, and its reported accuracy isn't a guarantee at a particular road point.

Pilot results:

| Route | Terrain samples (valid/total) | Projected horizontal length | Min/max terrain elevation (NHN) |
| --- | ---: | ---: | ---: |
| Neumarkt–Westerberg | 695/695 | 3121.6438 m | 63.5281 / 70.9931 m |
| Westerberg–Neumarkt | 688/688 | 3091.8039 m | 63.4905 / 70.9931 m |

All samples are bilinear. Maximum spacing is 5 m; original route vertices are retained. The source route bundle ID and binary-coordinate SHA-256 fingerprint bind each terrain profile to its route geometry. OSM node and way geometry checks found mapped ground candidates, not independently verified ground-level travel. **Road-deck verification is zero for both routes.** All roadDeckElevationM fields are null; all roadDeckVerified flags are false. This must not be interpreted as a surveyed road-deck profile or certified driving exam geometry. The real terrain provides a backdrop/elevation reference, not a guarantee of road-grade or lane-surface accuracy.

## Reproduce

On Debian/Ubuntu with Python GDAL bindings (`python3-gdal`) installed, from the project root:

```bash
/usr/bin/python3 scripts/terrain-profile.py \
  --route data/osnabrueck/routes/neumarkt-westerberg.json.gz \
  --dgm /path/dgm1_32_433_5793_1_ni_2023.tif \
  --dgm /path/dgm1_32_434_5791_1_ni_2023.tif \
  --dgm /path/dgm1_32_434_5792_1_ni_2023.tif \
  --dgm /path/dgm1_32_434_5793_1_ni_2023.tif \
  --output /path/new-profile.json.gz \
  --source-url 'https://dgm.stac.lgln.niedersachsen.de/collections/dgm1/items?bbox=8.0234,52.2717,8.0462,52.2878&limit=30' \
  --retrieved YYYY-MM-DD \
  --attribution 'LGLN (YEAR OF DATA ACCESS), CC BY 4.0; sampled by OsnaDrive from 2023 DGM1' \
  --licence 'CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/)' \
  --vertical-datum DHHN2016 --height-unit m --spacing 5
/usr/bin/python3 -B tests/test_terrain_profile.py -v
```

Use the actual retrieval date and year for a new download. The command creates a new file, never overwrites an existing profile. Gzip output is deterministic (empty header filename and zero mtime). Repeat with the reverse route. If a route changes, generate a fresh profile and check its fingerprint; do not silently reuse the old terrain samples.
