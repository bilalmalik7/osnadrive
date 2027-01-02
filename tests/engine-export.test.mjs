import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {exportScene,metricProjector} from '../scripts/export-engine-scene.mjs';
const data=new URL('../data/osnabrueck/',import.meta.url),json=p=>JSON.parse(p.endsWith('.gz')?gunzipSync(readFileSync(new URL(p,data))):readFileSync(new URL(p,data)));
test('metric export represents x east, y up and z north, preserves official data and unknown deck status',()=>{
 const project=metricProjector([52.27,8.04]);assert.deepEqual(project([52.27,8.04],3),[0,3,0]);assert.ok(project([52.271,8.04])[2]>100);assert.ok(project([52.27,8.041])[0]>60);
 const id='neumarkt-westerberg',manifest=json('manifest.json'),entry=manifest.routes.find(r=>r.id===id),pack=json('routes/'+id+'.json.gz'),lod2=json(entry.lod2),scene=exportScene(pack,entry,lod2);
 assert.equal(scene.roadDeck.status,'unverified');assert.ok(scene.route.every(p=>p[1]===0&&p.every(Number.isFinite)));
 assert.ok(scene.surfaces.road.length>100);assert.equal(scene.buildings.official.length,lod2.buildings.length);assert.ok(scene.buildings.fallback.length>0);assert.ok(scene.source.osm.length&&scene.source.lod2);assert.ok(scene.segments.every(s=>Number.isFinite(s.widthM)));
});
