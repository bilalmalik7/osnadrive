# LGLN LoD2 corridor model

`neumarkt-westerberg.json.gz` contains adapted 3D roof and wall surfaces for the
Neumarkt–Westerberg corridor, shared by both route directions. It was generated
from the official LGLN 1 km CityGML tiles below, retrieved on 2027-01-02. The
bundle records each tile's STAC item URL, asset URL and SHA-256. The original
128 MB of source tiles are not distributed here.

Tiles:

- `LoD2_32_433_5792_1_ni`
- `LoD2_32_433_5793_1_ni`
- `LoD2_32_434_5792_1_ni`
- `LoD2_32_434_5793_1_ni`

The importer retains 830 buildings whose ground-surface vertices fall within
120 m of either route. Wall and roof polygons are transformed from EPSG:25832
to WGS84; source heights remain metres in EPSG:7837 (DHHN2016 normal height).
For display, each building is placed on the flat map plane and its ground
elevation is subtracted from its roof/wall heights. This preserves the model's
shape but does not apply bare-earth or road-deck elevation to the driving scene.
The source-reported LoD2 surfaces are drawn as meshes; ground surfaces and
interior surfaces are not rendered.

**Attribution:** Quelle: Auszug aus den Geodaten des Landesamtes für
Geoinformation und Landesvermessung Niedersachsen, ©2027, CC BY 4.0, Daten
geändert. [Dataset details and licence](https://ni-lgln-opengeodata.hub.arcgis.com/datasets/f5d8dace5aa6479f95147bee4f80a276/about).
The derivative is distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Reproduce

Download the exact `lod2-gml` asset from each linked official STAC item in the
bundle's `source.items` to a local directory, then run:

```sh
python3 scripts/import-lgln-lod2.py \
  --route data/osnabrueck/routes/neumarkt-westerberg.json.gz \
  --route data/osnabrueck/routes/westerberg-neumarkt.json.gz \
  --tile /path/LoD2_32_433_5792_1_ni.gml \
  --tile /path/LoD2_32_433_5793_1_ni.gml \
  --tile /path/LoD2_32_434_5792_1_ni.gml \
  --tile /path/LoD2_32_434_5793_1_ni.gml \
  --output /path/neumarkt-westerberg.json.gz \
  --retrieved YYYY-MM-DD --corridor-m 120
python3 -B tests/test_import_lgln_lod2.py
```

The importer uses only Python's standard library, refuses to overwrite an
existing output, and does not download data itself. The emitted source metadata
is provenance, not a licence review or proof of positional accuracy. Run
`node scripts/validate-city-pack.mjs` after copying an approved bundle into the
city pack. Browser visual QA and verification that buildings do not hide quiz
targets remain required.
