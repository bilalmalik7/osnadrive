import test from 'node:test';
import assert from 'node:assert/strict';
import { local, hav } from '../js/geo.js';
import { buildModel } from '../js/analyze.js';
import { World } from '../js/sim.js';
import { inputState } from '../js/practice.js';
import { roadSurface, sidewalkSides, laneMarkingOffsets } from '../js/road.js';

// Deterministic synthetic junction/path geometry near Osnabrück.
// These do not assert actual street markings or control signs.
const origin=[52.27,8.04], j=local(origin,0,100,0);
const east=local(j,90,90,0), north=local(j,0,45,0);
function mappedWay(id,pts,tags,nodes=pts.map((p,i)=>id*100+i)){
  return {type:'way',id,tags:{highway:'residential',...tags},nodes,
    geometry:pts.map(([lat,lon])=>({lat,lon}))};
}
function fixture(points=[],tags={},extra=[]){
  const coords=points.length?points:[origin,j,local(j,0,150,0)];
  const r={routes:[{geometry:{coordinates:coords.map(p=>p.slice().reverse())},duration:40,
    legs:[{annotation:{nodes:coords.map((p,i)=>i+1)},steps:[
      {distance:coords.slice(1).reduce((d,p,i)=>d+hav(coords[i],p),0),name:'Synthetic test route',maneuver:{type:'depart'}},
      {distance:0,maneuver:{type:'arrive',location:coords.at(-1).slice().reverse()}}]}]}]};
  return buildModel(r,{elements:[mappedWay(1,coords,{width:'6',maxspeed:'30',...tags},coords.map((p,i)=>i+1)),...extra]},()=>.5);
}
function world(m){return new World(m,{density:0,manual:true,input:inputState()});}
function turnFixture(tags={},arms=[]){
  const m=fixture([origin,j,east],tags);
  const dist=m.line.cum[1];
  m.junctions=[{dist,p:j,inBrg:0,side:arms}];
  const t={dist,id:'qa-right-turn',dir:'right'};
  m.turns=[t,...m.turns];
  return {m,t};
}

test('right-turn cyclist follows mapped straight-through arm rather than learner turn',()=>{
  const northArm={brg:0,path:[j,north],inflow:true};
  const nonStraight={brg:270,path:[j,local(j,270,30,0)],inflow:true};
  const {m,t}=turnFixture({},[nonStraight,northArm]);
  const w=world(m);
  assert.equal(w.spawnBike(t),true);
  assert.equal(w.agents.length,1);
  const a=w.agents[0];
  assert.equal(a.kind,'bike');
  assert.equal(a.straightThrough,true);
  const last=a.path.at(a.path.total).p;
  assert.ok(hav(last,local(j,0,34,0))<.2,'bike continues north after learner turns east');
  assert.ok(hav(last,east)>50);
  assert.ok(a.passS>20 && a.passS<a.L);
  // Rendered trajectory carries legitimate right-side lateral offset.
  a.s=a.L-3;
  const pose=w.agentPose(a);
  assert.ok(hav(pose.p,a.path.at(a.s).p)<4);
});

test('right-turn cyclist is omitted if mapped straight-through arm is missing or biking prohibited',()=>{
  const {m,t}=turnFixture({},[{brg:270,path:[j,local(j,270,30,0)]}]);
  const w=world(m);
  assert.equal(w.spawnBike(t),false);
  assert.equal(w.agents.length,0);
  const prohibited=turnFixture({bicycle:'no'},[{brg:0,path:[j,north]}]);
  const noBike=world(prohibited.m);
  assert.equal(noBike.spawnBike(prohibited.t),false);
  assert.equal(noBike.agents.length,0);
});

function signalFixture(tags={}){
  const m=fixture([],tags);
  const h={id:'qa-signal',type:'signal',stopDist:80,dist:84,inBrg:0,
    sig:{G:10,Y:3,R:20,RY:2,off:15}}; // initial red; green from t=20
  m.hazards=[h];
  return {w:world(m),h};
}
test('signal bicycle needs an explicitly tagged relevant cycle lane',()=>{
  for(const tags of [{},{'cycleway:left':'lane'},{cycleway:'track'},{cycleway:'lane',bicycle:'no'}]){
    const {w,h}=signalFixture(tags);
    assert.equal(w.spawnSignalBike(h),false,JSON.stringify(tags));
    assert.equal(w.agents.length,0);
  }
  for(const tags of [{cycleway:'lane'},{'cycleway:right':'lane'},{'cycleway:both':'exclusive'}]){
    const {w,h}=signalFixture(tags);
    assert.equal(w.spawnSignalBike(h),true,JSON.stringify(tags));
    assert.equal(w.agents[0].signalId,h.id);
  }
});

test('signal bicycle stays behind red stop line, then moves after green',()=>{
  const {w,h}=signalFixture({'cycleway:right':'lane'});
  assert.equal(w.spawnSignalBike(h),true);
  const a=w.agents[0];
  for(let i=0;i<250;i++)w.step(.04);
  assert.equal(w.sig(h),'red');
  assert.ok(Math.abs(a.s-a.stopS)<.03,'bicycle has reached and waits at simulated stop line');
  const held=a.s;
  for(let i=0;i<200;i++)w.step(.04);
  assert.equal(w.sig(h),'redyellow'===w.sig(h)?'redyellow':'red');
  assert.equal(a.s,held,'no crossing before green');
  for(let i=0;i<100;i++)w.step(.04);
  assert.equal(w.sig(h),'green');
  assert.ok(a.s>held+5,'bicycle resumed on green');
});

test('road paths only generated for explicitly tagged sidewalks and mapped pedestrian/cycle ways',()=>{
  assert.deepEqual(sidewalkSides({}),[]);
  assert.deepEqual(sidewalkSides({sidewalk:'both','sidewalk:right':'no'}),[-1]);
  assert.deepEqual(sidewalkSides({sidewalk:'right'}),[1]);
  const plain=roadSurface(fixture());
  assert.equal(plain.paths.features.length,0,'no invented sidewalk in route-only geometry');
  const extras=[
    mappedWay(8,[local(origin,90,8,0),local(j,90,8,0)],{highway:'cycleway',width:'2.5'}),
    mappedWay(9,[local(origin,270,10,0),local(j,270,10,0)],{highway:'footway'}),
    mappedWay(10,[local(origin,90,12,0),local(j,90,12,0)],{highway:'footway',tunnel:'yes'})
  ];
  const m=fixture([origin,j],{sidewalk:'right','sidewalk:right:width':'2'},extras);
  const {surface,paths}=roadSurface(m);
  assert.ok(surface.features.length>0);
  assert.equal(paths.features.length,3,'one explicit sidewalk, one cycleway and one footway; tunnel skipped');
  assert.equal(paths.features.filter(f=>f.properties.kind==='cycle').length,1);
  assert.equal(paths.features.filter(f=>f.properties.kind==='foot').length,2);
  assert.equal(paths.features.filter(f=>!f.properties.estimated).length,2);
  for(const f of paths.features){
    const ring=f.geometry.coordinates[0];
    assert.deepEqual(ring[0],ring.at(-1));
    assert.ok(ring.flat().every(Number.isFinite));
  }
});

test('lane marking offsets derive from explicitly mapped lane counts',()=>{
  assert.deepEqual(laneMarkingOffsets({width:6,lanes:0,tags:{}}),[]);
  assert.deepEqual(laneMarkingOffsets({width:6,lanes:1,tags:{}}),[]);
  assert.deepEqual(laneMarkingOffsets({width:6,lanes:2,tags:{}}),[0]);
  assert.deepEqual(laneMarkingOffsets({width:12,lanes:4,tags:{}}),[-3,0,3]);
  assert.deepEqual(laneMarkingOffsets({width:6,lanes:2,tags:{lane_markings:'no'}}),[]);
});
