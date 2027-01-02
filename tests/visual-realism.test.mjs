import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraGeometry,unmappedBuildingFallback,vehicleVisualScale,lanePaintPlan,lanePaintIntervals} from '../js/visual-geometry.js';
import {hav,bearing} from '../js/geo.js';
import {cycleLaneLayout} from '../js/road.js';

test('Observation glance turns around the same fixed driver eye position',()=>{
 const p=[52.27,8.04];
 const forward=cameraGeometry('driver',p,0,0,800);
 const left=cameraGeometry('driver',p,0,270,800);
 const rear=cameraGeometry('driver',p,0,180,800);
 assert.deepEqual(forward.eye,left.eye);
 assert.deepEqual(forward.eye,rear.eye);
 assert.ok(Math.abs(bearing(left.eye,left.target)-270)<.01);
 assert.ok(Math.abs(bearing(rear.eye,rear.target)-180)<.01);
 assert.ok(Math.abs(hav(left.eye,left.target)-hav(rear.eye,rear.target))<.15);
});
test('Visual car and bus footprint matches actual simulation dimensions',()=>{
 for(const [model,vehicle] of [[{w:2.0,l:4.7},{wid:1.82,len:4.4}],[{w:2.5,l:10.4},{wid:2.5,len:10.5}]]){
  const [x,y,z]=vehicleVisualScale(model,vehicle);
  assert.ok(Math.abs(x*model.w-vehicle.wid)<1e-8);
  assert.ok(Math.abs(z*model.l-vehicle.len)<1e-8);
  assert.ok(y>.8&&y<1.2);
 }
 assert.deepEqual(vehicleVisualScale({w:1.8,l:4.4},{}),[1,1,1]);
});
test('Lane paint respects bus reservation, does not imply a coloured lane without OSM colour',()=>{
 const seg={tags:{highway:'primary',oneway:'yes',lanes:'3','bus:lanes':'yes|yes|designated','motorcar:lanes':'yes|yes|no'},fwd:true,oneway:true,width:10.5,lanes:3,rank:5};
 const layout=cycleLaneLayout(seg),plan=lanePaintPlan(seg);
 assert.equal(layout.slots.at(-1).kind,'bus');
 assert.ok(plan.some(p=>p.k==='solid'&&Math.abs(p.off-layout.slots[1].right)<.01));
 assert.ok(!plan.some(p=>p.k==='dash'&&Math.abs(p.off-layout.slots[1].right)<.01));
 const cycle={...seg,width:9,lanes:2,tags:{highway:'primary',oneway:'yes',lanes:'2','cycleway:right':'lane'}};
 assert.equal(lanePaintPlan(cycle).some(p=>p.k==='bike'),false);
 cycle.tags['cycleway:right:surface:colour']='red';
 assert.ok(lanePaintPlan(cycle).some(p=>p.k==='bike'&&p.c==='#a66a60'));
 assert.equal(lanePaintPlan({...cycle,tags:{...cycle.tags,lane_markings:'no'}}).length,0);
});
test('Lane paint avoids unresolved main-road junction areas but not tiny driveway arms',()=>{
 const model={segAt:()=>({width:8}),junctions:[{dist:10,maxSide:0},{dist:35,maxSide:3},{dist:42,maxSide:4},{dist:80,maxSide:2}]};
 assert.deepEqual(lanePaintIntervals(model,0,100),[[0,30],[47,75],[85,100]]);
 assert.deepEqual(lanePaintIntervals(model,34,41),[]);
});

test('chase target keeps the vehicle near the viewport centre',()=>{
 const c=cameraGeometry('chase',[52.27,8.04],0,0,800);
 assert.ok(hav(c.target,[52.27,8.04])<5);
});
test('partial LoD2 leaves unrelated mapped OSM footprints visible',()=>{
 const f=(x,y)=>({geometry:{coordinates:[[[x,y],[x+.0001,y],[x+.0001,y+.0001],[x,y+.0001],[x,y]]]}});
 const a=f(8.04,52.27),b=f(8.043,52.272);
 const official=[{surfaces:[{coordinates:a.geometry.coordinates[0].map(p=>[...p,10])}]}];
 assert.deepEqual(unmappedBuildingFallback([a,b],official),[b]);
});
