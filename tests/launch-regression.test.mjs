import test from 'node:test';
import assert from 'node:assert/strict';
import { local } from '../js/geo.js';
import { buildModel } from '../js/analyze.js';
import { examModel, examResult } from '../js/exam.js';
import { World } from '../js/sim.js';
import { inputState } from '../js/practice.js';

// Small deterministic, synthetic metric fixtures. These are not surveyed
// streets or assertions about the actual signs in Osnabrück.
const origin=[52.27,8.04];
const at=d=>local(origin,0,d,0);
function route(distances){
  const coords=distances.map(at);
  return {routes:[{
    geometry:{coordinates:coords.map(p=>[p[1],p[0]])},
    distance:distances.at(-1),duration:distances.at(-1)/8,
    legs:[{annotation:{nodes:coords.map((p,i)=>i+1)},steps:[
      {distance:distances.at(-1),name:'Synthetic QA street',maneuver:{type:'depart'}},
      {distance:0,maneuver:{type:'arrive',location:coords.at(-1).slice().reverse()}}
    ]}]
  }]};
}
function way(distances,tags,id=100,firstNode=1){
  return {type:'way',id,tags:{highway:'residential',...tags},
    nodes:distances.map((d,i)=>firstNode+i),
    geometry:distances.map(d=>{const [lat,lon]=at(d);return {lat,lon};})};
}
const build=(r,e=[])=>buildModel(r,{elements:e},()=>.5);

test('opposite-direction speed tags are not authoritative for this learner direction',()=>{
  const r=route([0,60,120]);
  const m=build(r,[way([0,60,120],{width:'6','maxspeed:backward':'30'})]);
  assert.equal(m.matched,1);
  assert.equal(m.seg[0].fwd,true,'route runs in the OSM way direction');
  assert.equal(m.seg[0].speedMapped,false,
    'backward-only restriction cannot be counted as verified on forward route');
  assert.ok(!m.limitSigns.some(s=>s.dist===0),'no invented mapped speed sign');
  const actual=build(r,[way([0,60,120],{width:'6','maxspeed:forward':'30','maxspeed:backward':'50'})]);
  assert.equal(actual.seg[0].speedMapped,true);
  assert.equal(actual.seg[0].limit,30);
});

test('road matching and explicit width coverage measure length, not vertices',()=>{
  const r=route([0,1,2,302]);
  const m=build(r,[way([0,1,2],{width:'6',maxspeed:'30'})]);
  const expected=(m.line.cum[2]-m.line.cum[0])/m.total;
  assert.ok(expected<.01);
  assert.ok(Math.abs(m.matched-expected)<.001,
    'two one-metre matched segments cannot imply 67% coverage of a 302m route');
  assert.ok(Math.abs(m.measured-expected)<.001,
    'explicit width coverage must also be distance-weighted');
});

test('short real route without enough scorable exercises cannot start mock exam',()=>{
  const m=examModel(build(route([0,40])));
  assert.equal(m.hazards.length,0);
  assert.equal(m.examEligible,false);
  assert.equal(typeof m.examBlockReason,'string');
  assert.ok(m.examBlockReason.length>0);
  assert.equal(examResult({points:100,passed:0,violations:[]},true).pass,false);
});

test('long synthetic route can have two labeled mock checks',()=>{
  const base=build(route([0,100,200,300,400]));
  const m=examModel(base);
  assert.ok(m.hazards.filter(h=>h.scenario).length>=2);
  assert.equal(m.examEligible,true);
  assert.equal(base.hazards.length,0,'exercise fixtures must not alter base map');
});

test('assisted drive completes full STOP and signal route without a deadlock or unsafe crossing',()=>{
  const m=build(route([0,100,200,400]));
  m.hazards=[
    {id:'qa-stop',type:'stop',dist:104,stopDist:100},
    {id:'qa-signal',type:'signal',dist:204,stopDist:200,sig:{G:20,Y:3,R:20,RY:1.5,off:22}},
  ];
  const random=Math.random;
  Math.random=()=>.5;
  try{
    const w=new World(m,{density:0,manual:true,input:{...inputState(),cruise:true}});
    let heldNearStop=0,passedStop=false;
    for(let i=0;i<7500&&!w.done;i++){
      w.step(.04);
      const front=w.ego.d+w.ego.len/2;
      if(Math.abs(front-100)<1.3&&w.ego.v<.2)heldNearStop+=.04;
      if(front>105)passedStop=true;
    }
    assert.ok(heldNearStop>=.8,'full stop before proceeding');
    assert.equal(passedStop,true,'assisted driver must leave STOP after it is clear');
    assert.equal(w.done,true,'must not get stuck during low-speed arrival creep');
    assert.ok(w.t<300);
    assert.ok(w.practice.passed>=2);
    assert.equal(w.practice.points,100);
  } finally {Math.random=random;}
});
