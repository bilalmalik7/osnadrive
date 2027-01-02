#!/usr/bin/env python3
"""Offline synthetic fixtures only: test terrain sampling, never assert actual Osnabrück elevations."""
import importlib.util
import pathlib
import tempfile
import unittest
import copy
import subprocess
import sys
import json
import gzip

import numpy as np
from osgeo import gdal, osr

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "terrain-profile.py"
spec = importlib.util.spec_from_file_location("terrain_profile", SCRIPT)
terrain = importlib.util.module_from_spec(spec)
spec.loader.exec_module(terrain)

X, Y = 435000., 5791800.
PROVENANCE = dict(source_url="https://example.invalid/synthetic-dgm-test", retrieved="2026-01-01",
                  attribution="Synthetic test fixture (not official data)", licence="Test-only fixture",
                  vertical_datum="DHHN2016", height_unit="m")


class TerrainProfileTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp.name)
        self.inverse = osr.CoordinateTransformation(terrain.crs(25832), terrain.crs(4326))
        self.coords = [list(self.inverse.TransformPoint(X + d, Y)[:2]) for d in (0, 20, 40, 60)]

    def tearDown(self):
        self.temp.cleanup()

    def raster(self, name="dgm.tif", delta=0, hole=False, epsg=25832, unit="m", compound=False):
        path = self.root / name
        ds = gdal.GetDriverByName("GTiff").Create(str(path), 80, 80, 1, gdal.GDT_Float32)
        ds.SetGeoTransform((X-10, 1, 0, Y+40, 0, -1))
        ref = terrain.crs(epsg)
        if compound:
            full = osr.SpatialReference()
            full.SetCompoundCS("UTM32N + DHHN2016", ref, terrain.crs(7837))
            ref = full
        ds.SetSpatialRef(ref)
        b = ds.GetRasterBand(1)
        b.SetUnitType(unit)
        b.SetNoDataValue(-9999)
        row, col = np.indices((80,80))
        # Plane with slope 0.1 m/m east and 0.05 m/m north, exactly 100 m at X,Y.
        z = 100 + (col + .5 - 10)*.1 + (40 - row - .5)*.05 + delta
        if hole:
            z[39,10] = -9999
        b.WriteArray(z)
        ds = None
        return path

    def bundle(self, structure=None, unmatched=False):
        tags = {"highway":"residential"}
        ways = []
        for i in range(3):
            if unmatched and i == 2:
                break
            extra = structure if structure and i == 1 else {}
            ways.append({"id":100+i, "type":"way", "nodes":[i+1, i+2],
                         "tags":{**tags,**extra},
                         "geometry":[{"lon":p[0], "lat":p[1]} for p in self.coords[i:i+2]]})
        return {"id":"synthetic", "routing":{"routes":[{"geometry":{"coordinates":self.coords},
                "legs":[{"annotation":{"nodes":[1,2,3,4]}}]}]},
                "osm":{"elements":ways}}

    def profile(self, bundle=None, tiles=None, **extra):
        return terrain.build_profile(bundle or self.bundle(), tiles or [terrain.Tile(self.raster())],
                                     **{**PROVENANCE, **extra})

    def test_projected_bilinear_and_profile_provenance(self):
        b = self.bundle()
        unchanged = copy.deepcopy(b)
        p = self.profile(b, spacing=5)
        self.assertEqual(p["horizontalCrs"], "EPSG:25832")
        self.assertEqual(p["verticalCrs"], "EPSG:7837")
        self.assertEqual(p["terrainSampleCoverage"], 1)
        self.assertEqual(p["roadDeckCoverage"], 0)
        self.assertAlmostEqual(p["lengthM"], 60, places=3)
        self.assertAlmostEqual(p["samples"][0]["terrainElevationM"], 100, places=3)
        self.assertAlmostEqual(p["samples"][-1]["terrainElevationM"], 106, places=3)
        self.assertTrue(all(abs(s["terrainGradeMPerM"] - .1) < .001 for s in p["samples"][1:]))
        self.assertTrue(all(s["roadDeckElevationM"] is None and not s["roadDeckVerified"] for s in p["samples"]))
        self.assertEqual(len(p["source"]["files"][0]["sha256"]), 64)
        self.assertEqual(p["source"]["files"][0]["verticalDatumEvidence"], "operator_declared")
        self.assertEqual(b, unchanged)
        stations = [s["stationM"] for s in p["samples"]]
        self.assertTrue(all(0 < b-a <= 5.0001 for a,b in zip(stations,stations[1:])))

    def test_structures_and_unknown_are_conservative(self):
        for structure in ({"bridge":"yes"}, {"tunnel":"yes"}, {"layer":"1"}, {"covered":"yes"}):
            with self.subTest(structure=structure):
                p = self.profile(self.bundle(structure=structure, unmatched=True))
                self.assertEqual([seg["status"] for seg in p["structureSegments"]],
                                 ["mapped_ground_candidate","structure_unverified","structure_unknown"])
                hazard = [s for s in p["samples"] if s["structureStatus"] != "mapped_ground_candidate"]
                self.assertTrue(hazard)
                self.assertTrue(all(s["terrainGradeMPerM"] is None and s["roadDeckElevationM"] is None for s in hazard))
                self.assertTrue(all(s["terrainElevationM"] is not None for s in hazard))

    def test_nodata_overlap_and_edge_not_hidden(self):
        tile = terrain.Tile(self.raster(hole=True))
        self.assertEqual(tile.sample(X,Y), (None,"nodata"))
        self.assertEqual(tile.sample(X-100,Y), (None,"outside"))
        self.assertEqual(tile.sample(X-9.9,Y)[1], "nearest_edge")
        one = terrain.Tile(self.raster("a.tif"))
        two = terrain.Tile(self.raster("b.tif",delta=3))
        self.assertEqual(terrain.sample_tiles([one,two],X,Y), (None,"overlap_conflict",["a.tif","b.tif"]))
        p = self.profile(tiles=[one,two])
        self.assertEqual(p["terrainValidSamples"],0)
        self.assertEqual(p["terrainSampleCoverage"],0)
        self.assertTrue(all(s["terrainGradeMPerM"] is None for s in p["samples"]))

    def test_crs_units_and_datum_rejected(self):
        with self.assertRaisesRegex(ValueError, "UTM"):
            terrain.Tile(self.raster("wrong-crs.tif",epsg=4326))
        with self.assertRaisesRegex(ValueError, "not metres"):
            terrain.Tile(self.raster("wrong-unit.tif",unit="ft"))
        with self.assertRaisesRegex(ValueError, "DHHN2016"):
            self.profile(vertical_datum="WGS84")
        tile = terrain.Tile(self.raster("embedded-compound.tif",compound=True))
        self.assertTrue(tile.vertical_in_crs)

    def test_stations_keep_vertices_without_duplicate_distances(self):
        points = [(0.,0.),(0.,0.),(6.,0.),(6.,0.),(10.,0.),(10.,0.)]
        stations, length = terrain.make_stations(points,5)
        self.assertEqual(length,10.)
        self.assertEqual([x[0] for x in stations],[0.,3.,6.,10.])
        self.assertEqual(stations[-1][1:3],(3,1.0))
        with self.assertRaisesRegex(ValueError,"route length"):
            terrain.make_stations([(0.,0.),(0.,0.)],5)
    
    def test_publisher_metadata_datum_and_identifier(self):
        path = self.raster()
        xml = """<metadaten>
        <KACHELNAME>dgm</KACHELNAME><AKTUALITAET>2023-06-04</AKTUALITAET>
        <GENAUIGKEIT>0.3</GENAUIGKEIT><LOS>L2301</LOS>
        <KOORDINATENREFERENZSYSTEM_LAGE>ETRS89_UTM32</KOORDINATENREFERENZSYSTEM_LAGE>
        <KOORDINATENREFERENZSYSTEM_HOEHE>DE_DHHN2016_NH</KOORDINATENREFERENZSYSTEM_HOEHE>
        </metadaten>"""
        metadata = path.with_suffix(".xml")
        metadata.write_text(xml)
        p = self.profile(tiles=[terrain.Tile(path)])
        entry = p["source"]["files"][0]
        self.assertEqual(entry["verticalDatumEvidence"], "publisher_sidecar")
        self.assertEqual(entry["publisherMetadata"]["acquisitionDate"], "2023-06-04")
        self.assertEqual(entry["publisherMetadata"]["reportedAccuracyM"], .3)
        metadata.write_text(xml.replace("DE_DHHN2016_NH","wrong_datum"))
        with self.assertRaisesRegex(ValueError, "CRS/datum mismatch"):
            terrain.Tile(path)
        metadata.write_text(xml.replace("<KACHELNAME>dgm","<KACHELNAME>other"))
        with self.assertRaisesRegex(ValueError, "identifier mismatch"):
            terrain.Tile(path)

    def test_missing_annotation_means_unknown_structure(self):
        b = self.bundle()
        b["routing"]["routes"][0]["legs"] = []
        p = self.profile(b)
        self.assertTrue(all(s["structureStatus"] == "structure_unknown" and s["terrainGradeMPerM"] is None
                            for s in p["samples"]))

    def test_cli_writes_new_output_and_wont_overwrite(self):
        route = self.root / "route.json.gz"
        with gzip.open(route, "wt", encoding="utf-8") as f:
            json.dump(self.bundle(), f)
        output = self.root / "profile.json.gz"
        command = [sys.executable,str(SCRIPT),"--route",str(route),"--dgm",str(self.raster()),
                   "--output",str(output),"--source-url",PROVENANCE["source_url"],
                   "--retrieved",PROVENANCE["retrieved"],"--attribution",PROVENANCE["attribution"],
                   "--licence",PROVENANCE["licence"],"--vertical-datum","DHHN2016","--height-unit","m"]
        result = subprocess.run(command,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(json.loads(gzip.decompress(output.read_bytes()))["sampleCount"], self.profile()["sampleCount"])
        repeated = subprocess.run(command,capture_output=True,text=True)
        self.assertEqual(repeated.returncode,1)
        self.assertIn("new separate file", repeated.stderr)
        second = self.root / "profile2.json.gz"
        command[command.index("--output")+1] = str(second)
        retried = subprocess.run(command,capture_output=True,text=True)
        self.assertEqual(retried.returncode,0,retried.stderr)
        self.assertEqual(output.read_bytes(), second.read_bytes())


if __name__ == "__main__":
    unittest.main()
