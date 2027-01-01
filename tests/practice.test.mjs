import test from 'node:test';
import assert from 'node:assert/strict';
import { Line, local, hav } from '../js/geo.js';
import { roadWidth, roadSurface, laneCenter, routePose } from '../js/road.js';
import { World } from '../js/sim.js';
import { inputState, PracticeScore, driverStep } from '../js/practice.js';
import { buildModel } from '../js/analyze.js';

const start=[52.27,8.04], bend=local(start,0,80,0), end=local(bend,90,120,0);
const route={routes:[{geometry:{coordinates:[start,bend,end].map(p=>[p[1],p[0]])},duration:30,legs:[{annotation:{nodes:[1,2,3]},steps:[{distance:200,maneuver:{type:'depart'}},{distance:0,maneuver:{type:'arrive',location:[end[1],end[0]]}}]}]}]};
const osm={elements:[{type:'way',id:10,tags:{highway:'residential',width:'6',maxspeed:'30',lanes:'2'},nodes:[1,2,3],geometry:[start,bend,end].map(p=>({lat:p[0],lon:p[1]}))}]};
const model=()=>buildModel(route,osm,()=>.5);
test('shared metric widths and one-way lane centers',()=>{
 assert.deepEqual(roadWidth({width:'7.2 m'}),{metres:7.2,measured:true});
 assert.equal(roadWidth({highway:'residential',lanes:'2'}).metres,6);
 assert.equal(roadWidth({highway:'residential',width:'8 ft'}).measured,false);
 assert.equal(laneCenter({width:6,lanes:2,oneway:false}),1.5);
 assert.equal(laneCenter({width:3.2,lanes:1,oneway:true}),0);
});
test('road polygons follow routed geometry and turn pose is continuous',()=>{
 const m=model(); assert.equal(m.matched,1);
 const roads=roadSurface(m); assert.ok(roads.surface.features.length>=1);
 const ring=roads.surface.features.at(-1).geometry.coordinates[0];
 assert.deepEqual(ring[0],ring.at(-1)); assert.ok(ring.flat().every(Number.isFinite));
 const x=routePose(m.line,m.line.cum[1]-.02,1.5), y=routePose(m.line,m.line.cum[1]+.02,1.5);
 assert.ok(hav(x.p,y.p)<.2,'no side-to-side teleport at a sharp corner');
});
test('nearest geometry matches when OSRM node annotations unavailable',()=>{
 const r=structuredClone(route);delete r.routes[0].legs[0].annotation;
 assert.equal(buildModel(r,osm,()=>.5).matched,1);
});
test('manual throttle, brake, steering and indicators',()=>{
 const input=inputState(), v={v:0,wid:1.82,lat:1.5}, seg={width:6,lanes:2};
 input.throttle=true;for(let i=0;i<50;i++)driverStep(v,input,.04,seg);
 assert.ok(v.v>4.5);
 const before=v.lat;input.left=true;input.signal=-1;driverStep(v,input,.1,seg);
 assert.ok(v.lat<before);assert.equal(v.blink,-1);
 input.brake=true;for(let i=0;i<30;i++)driverStep(v,input,.04,seg);
 assert.equal(v.v,0);
});
test('manual world stays stopped until throttle and reaches destination with points',()=>{
 const m=model(), input=inputState(), w=new World(m,{density:0,manual:true,input});
 const initial=w.ego.d;for(let i=0;i<60;i++)w.step(.04);assert.equal(w.ego.d,initial);
 input.throttle=true;
 for(let i=0;i<160;i++)w.step(.04);
 assert.ok(w.ego.d>12);assert.ok(w.practice.points<100,'sustained speeding should score a deduction');
 input.throttle=false;input.brake=true;for(let i=0;i<100;i++)w.step(.04);
 assert.equal(w.ego.v,0);
 input.brake=false;input.throttle=true;for(let i=0;i<3000&&!w.done;i++)w.step(.04);
 assert.ok(w.done);assert.ok(w.ego.d<=m.total);
});
test('score counts simulated red crossing only once',()=>{
 const h={id:1,stopDist:20,type:'signal'}, p=new PracticeScore(), w={ego:{d:19,v:3,len:4,blink:0},m:{hazards:[h],turns:[],limitAt:()=>30},sig:()=> 'red',busy:()=>false};
 p.monitor(w,17,.04,{});p.monitor(w,17,.04,{});
 assert.equal(p.points,80);assert.equal(p.violations.length,1);
});
test('guided mode still moves without manual pedal input',()=>{
 const w=new World(model(),{density:0,manual:false});for(let i=0;i<250;i++)w.step(.04);assert.ok(w.ego.d>10);
});
test('full stop credit and missed stop are each scored once',()=>{
 const h={id:3,stopDist:20,type:'stop'};
 const w={ego:{d:16,v:0,len:4,blink:0},m:{hazards:[h],turns:[],limitAt:()=>30},busy:()=>false};
 const safe=new PracticeScore(),unsafe=new PracticeScore();
 for(let i=0;i<30;i++)safe.monitor(w,16,.04,{});
 w.ego.d=19;w.ego.v=2;
 safe.monitor(w,16,.04,{});unsafe.monitor(w,16,.04,{});
 assert.equal(safe.passed,1);assert.equal(safe.points,100);assert.equal(unsafe.points,88);
});
test('road edge confines assisted steering for vehicle width',()=>{
 const input=inputState(), v={v:8,wid:1.82,lat:1.5};
 input.right=true;const seg={width:6,lanes:2};
 for(let i=0;i<100;i++)driverStep(v,input,.04,seg);
 assert.ok(v.lat+v.wid/2<3.00001);
});
test('traffic off has no generated agents',()=>{
 const m=model();m.hazards=[{id:1,type:'zebra',stopDist:40,dist:43}];
 const w=new World(m,{density:0,manual:false});for(let i=0;i<250;i++)w.step(.04);
 assert.equal(w.agents.length,0);
});
test('OSM building footprints are kept separate from road matching',()=>{
 const b=structuredClone(osm);
 const a=local(start,90,12,0), q=local(a,0,10,0), r=local(q,90,10,0), t=local(r,180,10,0);
 b.elements.push({type:'way',id:100,tags:{building:'yes','building:levels':'3'},geometry:[a,q,r,t,a].map(p=>({lat:p[0],lon:p[1]}))});
 const m=buildModel(route,b,()=>.5);
 assert.equal(m.roadWays.length,1);assert.equal(m.buildings.length,1);
 assert.ok(Math.abs(m.buildings[0].properties.height-9.3)<.001);
});
test('route-only fallback still generates a driveable surface and estimated limits',()=>{
 const m=buildModel(route,{elements:[]},()=>.5);
 assert.equal(m.matched,0); assert.equal(m.seg[0].speedMapped,false);
 assert.ok(roadSurface(m).surface.features.length);
 const input=inputState(),w=new World(m,{density:0,manual:true,input});
 input.throttle=true;for(let i=0;i<200;i++)w.step(.04);
 assert.equal(w.practice.points,100);
});

import { examModel, examResult } from '../js/exam.js';
test('exam adds labeled scenarios without mutating real route dataset',()=>{
  const base=buildModel(route,{elements:[]},()=>.5);
  const exam=examModel(base);
  assert.equal(base.hazards.length,0);
  assert.ok(exam.hazards.some(h=>h.scenario));
  assert.equal(exam.segAt(10).scenarioLimit,true);
  assert.equal(exam.limitAt(10),30);
  assert.equal(base.segAt(10).speedMapped,false);
});
test('mock exam pass requires completion, checks, and no serious errors',()=>{
  assert.equal(examResult({points:95,passed:3,violations:[]},true).pass,true);
  assert.equal(examResult({points:100,passed:5,violations:[]},false).pass,false);
  assert.equal(examResult({points:88,passed:4,violations:[{points:12}]},true).pass,false);
  assert.equal(examResult({points:100,passed:0,violations:[]},true).pass,false);
});
test('one-click assistance moves the vehicle with no held key and brake overrides it',()=>{
  const input={...inputState(),cruise:true};
  const w=new World(model(),{density:0,manual:true,input});
  for(let i=0;i<200;i++)w.step(.04);
  assert.ok(w.ego.d>15);
  input.brake=true;for(let i=0;i<200;i++)w.step(.04);
  assert.equal(w.ego.v,0);
});
test('fallback route uses OSRM road names where available',()=>{
 const r=structuredClone(route);r.routes[0].legs[0].steps[0].name='Example Street';
 const m=buildModel(r,{elements:[]},()=>.5);assert.equal(m.nameAt(5),'Example Street');
});
