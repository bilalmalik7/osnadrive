"""Synthetic graph fixtures only; none of these represent mapped Osnabrück roads."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
SCRIPT=ROOT/"scripts/import-osm-city.py"
spec=importlib.util.spec_from_file_location("osm_importer",SCRIPT)
m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)

class OfflineImporterTest(unittest.TestCase):
    def setUp(self):
        # Deliberately fictitious data, outside city. IDs invented for unit testing.
        self.nodes={1:((52.0,8.0),{}),2:((52.0,8.001),{}),
                    3:((52.001,8.001),{"highway":"traffic_signals"}),
                    4:((52.001,8.0),{}),5:((52.0005,8.0005),{"barrier":"bollard"})}
        self.ways={100:([1,2],{"highway":"residential","oneway":"yes"}),
                   200:([2,3],{"highway":"residential","name":"Synthetic street","lanes":"2"}),
                   300:([3,4,1],{"highway":"residential"}),
                   400:([1,3],{"highway":"footway"}),
                   500:([1,3],{"highway":"residential","access":"private"}),
                   600:([1,5,3],{"highway":"service"})}

    def test_graph(self):
        g, incoming=m.graph_from(self.nodes,self.ways)
        self.assertIn(100,[e[1] for e in g[1]])
        self.assertNotIn(100,[e[1] for e in g[2]])
        self.assertFalse(any(e[1] in (400,500,600) for edges in g.values() for e in edges))
        self.assertEqual(m.direction({"highway":"residential","oneway":"-1"}),-1)
        self.assertEqual(m.direction({"highway":"residential","junction":"roundabout"}),1)
        self.assertFalse(m.access({"motor_vehicle":"yes","access:conditional":"no @ (Mo)"}))

    def test_route_and_context(self):
        source={"name":"SYNTHETIC TEST FIXTURE — NOT REAL MAP DATA","url":"https://example.invalid",
                "licence":"Test fixture","attribution":"Synthetic data","retrieved":"2026-01-01"}
        manifest,bundles,errors=m.build(self.nodes,self.ways,[],source,"synthetic-only",
              [("synthetic-test",list(self.nodes[1][0]),list(self.nodes[2][0]))])
        self.assertFalse(errors)
        pack=bundles["synthetic-test"]
        route=pack["routing"]["routes"][0]
        self.assertEqual(route["legs"][0]["annotation"]["nodes"],[1,2])
        self.assertEqual(route["geometry"]["coordinates"],[[8,52],[8.001,52]])
        self.assertAlmostEqual(sum(s["distance"] for s in route["legs"][0]["steps"]),route["distance"])
        self.assertTrue(any(x.get("tags",{}).get("highway")=="traffic_signals" for x in pack["osm"]["elements"]))
        self.assertTrue(any(x.get("tags",{}).get("highway")=="footway" for x in pack["osm"]["elements"]))
        with tempfile.TemporaryDirectory() as td:
            out=Path(td); (out/"routes").mkdir()
            (out/"manifest.json").write_text(json.dumps(manifest))
            (out/"routes/synthetic-test.json").write_text(json.dumps(pack))
            subprocess.run(["node",str(ROOT/"scripts/validate-city-pack.mjs"),str(out/"manifest.json")],check=True,capture_output=True)

    def test_restrictions(self):
        members=[{"type":"way","ref":"100","role":"from"},{"type":"node","ref":"2","role":"via"},
                 {"type":"way","ref":"200","role":"to"}]
        restrictions=[(900,{"restriction":"no_left_turn"},members)]
        g,inc=m.graph_from(self.nodes,self.ways)
        ids,_,_=m.route(self.nodes,g,inc,m.Restrictions(restrictions,self.ways),self.nodes[1][0],self.nodes[3][0])
        self.assertEqual(ids,[1,4,3])

    def test_reachable_snap_avoids_parking(self):
        # Destination 4 is closest but only reachable via a parking aisle.
        # The importer must select a nearby reachable mapped public street instead.
        nodes={1:((52,8),{}),2:((52,8.001),{}),
               3:((52,8.002),{}),4:((52,8.0021),{}),5:((52,8.0022),{})}
        ways={100:([1,2,3],{"highway":"residential"}),
              200:([3,4],{"highway":"service","service":"parking_aisle"}),
              300:([4,5],{"highway":"residential"})}
        g,inc=m.graph_from(nodes,ways)
        ids,_,snap=m.route(nodes,g,inc,m.Restrictions([],ways),nodes[1][0],nodes[4][0],ways)
        self.assertEqual(ids,[1,2,3]); self.assertGreater(snap[1],0)

    def test_xml_and_incomplete_cli(self):
        # A tiny, intentionally fictitious source. The production six routes must fail.
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/"test.osm"; out=Path(td)/"pack"
            p.write_text("""<osm version="0.6"><node id="1" lat="52.0" lon="8.0"/>
              <node id="2" lat="52.0" lon="8.001"/><way id="100"><nd ref="1"/><nd ref="2"/>
              <tag k="highway" v="residential"/></way></osm>""")
            nodes,ways,relations=m.load_osm(p)
            self.assertEqual(ways[100][0],[1,2]); self.assertFalse(relations)
            result=subprocess.run(["python3",str(SCRIPT),"--input",str(p),"--output",str(out),
              "--source-url","https://example.invalid","--source-name","Synthetic only","--retrieved","2026-01-01",
              "--version","synthetic-only","--route","neumarkt-westerberg"],capture_output=True)
            self.assertNotEqual(result.returncode,0); self.assertFalse(out.exists())

if __name__=="__main__":
    unittest.main()
