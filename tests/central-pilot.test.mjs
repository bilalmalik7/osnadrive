import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {buildModel} from '../js/analyze.js';
import {validateCityManifest,validateCityRoute} from '../js/city-pack.js';
import {World} from '../js/sim.js';
import {inputState} from '../js/practice.js';
const dir=new URL('../data/osnabrueck/',import.meta.url), manifest=validateCityManifest(JSON.parse(readFileSync(new URL('manifest.json',dir))));
const ids=manifest.routes.map(r=>r.id);
assert.ok(ids.length>=12,'all six reference corridors in both directions must be present');
for(const id of ids)test(`Reference-city route ${id} completes with normal traffic in assisted mode`,()=>{
 const entry=manifest.routes.find(x=>x.id===id);assert.ok(entry);
 const pack=validateCityRoute(JSON.parse(gunzipSync(readFileSync(new URL('routes/'+id+'.json.gz',dir)))),entry);
 let state=456;const original=Math.random;Math.random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/2**32);
 try{
  const m=buildModel(pack.routing,pack.osm,Math.random);assert.equal(m.matched,1);
  const world=new World(m,{density:2,manual:true,input:{...inputState(),cruise:true}});
  let traffic=0;
  for(let i=0;i<35000&&!world.done;i++){
   world.step(.04);traffic=Math.max(traffic,world.vehicles.length);
   assert.ok(Number.isFinite(world.ego.d)&&Number.isFinite(world.ego.v)&&world.pose(world.ego).p.every(Number.isFinite));
  }
  assert.ok(world.done,'assisted central route must finish');assert.ok(traffic>3,'route needs meaningful traffic');
 }finally{Math.random=original;}
});
