"""Synthetic CityGML fixtures only; none of these represent mapped Osnabrück buildings."""
import gzip
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/import-lgln-lod2.py"
spec = importlib.util.spec_from_file_location("lod2_importer", SCRIPT)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


GML = """<core:CityModel xmlns:core="http://www.opengis.net/citygml/1.0"
 xmlns:bldg="http://www.opengis.net/citygml/building/1.0"
 xmlns:gml="http://www.opengis.net/gml" xmlns:gen="http://www.opengis.net/citygml/generics/1.0">
 <gml:boundedBy><gml:Envelope srsName="urn:adv:crs:ETRS89_UTM32*DE_DHHN2016_NH"/></gml:boundedBy>
 <core:cityObjectMember><bldg:Building gml:id="synthetic-building">
  <bldg:measuredHeight uom="urn:adv:uom:m">8</bldg:measuredHeight>
  <gen:stringAttribute name="Lizenz"><gen:value>CC-BY-4.0</gen:value></gen:stringAttribute>
  <gen:stringAttribute name="Eigentuemer"><gen:value>Landesamt für Geoinformation</gen:value></gen:stringAttribute>
  <gen:stringAttribute name="DachtypName"><gen:value>PolyGableRoof</gen:value></gen:stringAttribute>
  <bldg:boundedBy><bldg:GroundSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon>
   <gml:exterior><gml:LinearRing><gml:posList srsDimension="3">434000 5792000 60 434010 5792000 60 434010 5792010 60 434000 5792010 60 434000 5792000 60</gml:posList></gml:LinearRing></gml:exterior>
  </gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:GroundSurface></bldg:boundedBy>
  <bldg:boundedBy><bldg:WallSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon>
   <gml:exterior><gml:LinearRing><gml:posList srsDimension="3">434000 5792000 60 434010 5792000 60 434010 5792000 68 434000 5792000 60</gml:posList></gml:LinearRing></gml:exterior>
  </gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:WallSurface></bldg:boundedBy>
  <bldg:boundedBy><bldg:RoofSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon>
   <gml:exterior><gml:LinearRing><gml:posList srsDimension="3">434000 5792000 68 434010 5792000 68 434010 5792010 68 434000 5792010 68 434000 5792000 68</gml:posList></gml:LinearRing></gml:exterior>
  </gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:RoofSurface></bldg:boundedBy>
 </bldg:Building></core:cityObjectMember>
</core:CityModel>"""


class Lod2ImporterTest(unittest.TestCase):
    def test_epsg25832_conversion_round_trips_osnabruck_coordinates(self):
        lon, lat = 8.0449, 52.2727
        easting, northing = m.wgs84_to_utm32(lon, lat)
        converted = m.utm32_to_wgs84(easting, northing)
        self.assertAlmostEqual(converted[0], lon, places=6)
        self.assertAlmostEqual(converted[1], lat, places=6)

    def test_extracts_3d_roof_and_wall_surfaces_inside_route_corridor(self):
        route = [[m.wgs84_to_utm32(8.04, 52.28), m.wgs84_to_utm32(8.05, 52.28)]]
        root = m.ET.fromstring(GML)
        building = next(node for node in root.iter() if m.local_name(node.tag) == "Building")
        result = m.parse_building(building, route, 1000)
        self.assertEqual(result["id"], "synthetic-building")
        self.assertEqual(result["groundElevationM"], 60)
        self.assertEqual(result["measuredHeightM"], 8)
        self.assertEqual(result["roofType"], "PolyGableRoof")
        self.assertEqual([surface["type"] for surface in result["surfaces"]], ["WallSurface", "RoofSurface"])
        self.assertTrue(all(len(point) == 3 for surface in result["surfaces"] for point in surface["coordinates"]))

    def test_rejects_buildings_outside_route_corridor(self):
        route = [[m.wgs84_to_utm32(8.1, 52.28), m.wgs84_to_utm32(8.11, 52.28)]]
        root = m.ET.fromstring(GML)
        building = next(node for node in root.iter() if m.local_name(node.tag) == "Building")
        self.assertIsNone(m.parse_building(building, route, 10))

    def test_skips_buildings_without_the_lgln_cc_by_license(self):
        route = [[m.wgs84_to_utm32(8.04, 52.28), m.wgs84_to_utm32(8.05, 52.28)]]
        root = m.ET.fromstring(GML)
        building = next(node for node in root.iter() if m.local_name(node.tag) == "Building")
        for node in building.iter():
            if m.local_name(node.tag) == "stringAttribute" and node.get("name") == "Lizenz":
                next(child for child in node if m.local_name(child.tag) == "value").text = "restricted"
        self.assertIsNone(m.parse_building(building, route, 1000))

    def test_writes_deterministic_provenance_pack_without_overwriting(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            route = root / "route.json.gz"
            route_data = {"id": "synthetic-route", "routing": {"routes": [{"geometry": {"coordinates": [[8.04, 52.28], [8.05, 52.28]]}}]}}
            with gzip.open(route, "wt", encoding="utf-8") as stream:
                json.dump(route_data, stream)
            tile = root / "LoD2_32_434_5792_1_ni.gml"
            tile.write_text(GML, encoding="utf-8")
            output = root / "bundle.json.gz"
            args = ([route], [tile], output, m.date(2027, 1, 2), 1000)
            self.assertEqual(m.import_tiles(*args), 1)
            first = output.read_bytes()
            second = root / "bundle-again.json.gz"
            self.assertEqual(m.import_tiles([route], [tile], second, m.date(2027, 1, 2), 1000), 1)
            self.assertEqual(second.read_bytes(), first)
            with gzip.open(output, "rt", encoding="utf-8") as stream:
                pack = json.load(stream)
            self.assertEqual(pack["source"]["licence"], "CC BY 4.0")
            self.assertIn("Daten geändert", pack["source"]["attribution"])
            self.assertEqual(pack["source"]["items"][0]["sha256"], m.sha256_file(tile))
            with self.assertRaises(FileExistsError):
                m.import_tiles(*args)


if __name__ == "__main__":
    unittest.main()
