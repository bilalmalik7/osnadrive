import test from 'node:test';
import assert from 'node:assert/strict';
import { hav, local } from '../js/geo.js';
import { buildModel } from '../js/analyze.js';
import { World } from '../js/sim.js';
import { quizContext } from '../js/quiz-context.js';
import { inputState } from '../js/practice.js';

// Synthetic OSM/OSRM fixture, not evidence of actual street infrastructure.
// Test the real World actor and its geometry, not an object carrying a quiz ID.
function signalWorld(tags = {'cycleway:right':'lane'}, {reverse=false} = {}){
  const origin=[52.27,8.04];
  const coords=[origin,local(origin,0,100,0),local(origin,0,230,0)];
  const nodes=[101,102,103];
  const r={routes:[{geometry:{coordinates:coords.map(p=>p.slice().reverse())},duration:40,
    legs:[{annotation:{nodes},steps:[
      {distance:coords.slice(1).reduce((d,p,i)=>d+hav(coords[i],p),0),name:'Synthetic approach',maneuver:{type:'depart'}},
      {distance:0,maneuver:{type:'arrive',location:coords.at(-1).slice().reverse()}}]}]}]};
  const osm={elements:[{type:'way',id:10,tags:{highway:'residential',width:'8',lanes:'2',maxspeed:'30',...tags},
    nodes:reverse?nodes.slice().reverse():nodes,
    geometry:(reverse?coords.slice().reverse():coords).map(([lat,lon])=>({lat,lon}))}]};
  const m=buildModel(r,osm,()=>.5);
  const h={type:'signal',id:'scene-qa-signal',stopDist:80,dist:84,inBrg:0,sig:{G:10,Y:3,R:40,RY:2,off:15}};
  m.hazards=[h];
  const w=new World(m,{density:0,manual:true,input:inputState()});
  w.ego.d=h.stopDist-8;
  w.ego.v=0;
  return {w,h};
}

function waitingBike(w,h){
  assert.equal(w.spawnSignalBike(h),true,'fixture must spawn the mapped cyclist');
  const a=w.agents.at(-1);
  // Real integration reaches the waiting position, not a forged stopS.
  for(let i=0;i<300;i++) w.step(.04);
  assert.equal(w.sig(h),'red');
  assert.ok(Math.abs(a.s-a.stopS)<.03,'actor must genuinely arrive before a red question');
  assert.equal(a.motionV,0,'a waiting cyclist must not animate as moving');
  return a;
}

test('scene quiz: real waiting cyclist is near the mapped stop line, on the right, and only eligible while red',()=>{
  const {w,h}=signalWorld();
  const a=waitingBike(w,h);
  const p=w.agentPose(a).p,s=w.m.line.at(h.stopDist).p;
  assert.ok(hav(p,s)<5,'cyclist actually near the stop line');
  assert.ok(p[1]>s[1],'right-hand approach on this northbound fixture');
  assert.equal(quizContext(w,'signalbike',{h}).actor,a);
  w.t=40; // phase wraps to green
  assert.equal(w.sig(h),'green');
  assert.equal(quizContext(w,'signalbike',{h}).ready,false);
});

test('scene quiz: does not ask a cyclist question while that actor is still approaching',()=>{
  const {w,h}=signalWorld();
  assert.equal(w.spawnSignalBike(h),true);
  const a=w.agents[0];
  assert.ok(a.s < a.stopS-10);
  assert.equal(quizContext(w,'signalbike',{h}).ready,false);
  // Merely being close to a stop does not mean the actor has come to rest.
  a.s=a.stopS-1.2;
  assert.equal(quizContext(w,'signalbike',{h}).ready,false,'bike is still moving toward the line');
});

test('scene quiz: stale actor IDs/stopS cannot authorize a cyclist waiting elsewhere',()=>{
  const {w,h}=signalWorld();
  const a=waitingBike(w,h);
  const realPose=w.agentPose.bind(w);
  // A stale path/pose points 18 m before the line, near the learner.
  // The actor still has the same ID, progress and stopS.
  w.agentPose=x=>x===a?{p:local(w.m.line.at(h.stopDist-18).p,0,0,3.2),h:0}:realPose(x);
  assert.equal(quizContext(w,'signalbike',{h}).ready,false);
});

test('scene quiz: cyclist with an unavailable or non-finite world pose cannot authorize a question',()=>{
  const {w,h}=signalWorld();
  const a=waitingBike(w,h);
  for(const unavailable of [()=>null,()=>({p:[NaN,8.04]}),()=>{throw new Error('pose unavailable')}]){
    w.agentPose=unavailable;
    assert.equal(quizContext(w,'signalbike',{h}).ready,false);
  }
  assert.ok(a.signalId===h.id);
});

test('scene quiz: a cyclist on the opposite side cannot support a beside-you cycle-lane question',()=>{
  const {w,h}=signalWorld();
  const a=waitingBike(w,h);
  const realPose=w.agentPose.bind(w);
  w.agentPose=x=>x===a?{p:local(w.m.line.at(h.stopDist-1).p,0,0,-3.2),h:0}:realPose(x);
  assert.equal(quizContext(w,'signalbike',{h}).ready,false);
});

test('scene spawning: explicit side prohibitions and contraflow direction override ambiguous lane tags',()=>{
  for(const tags of [
    {cycleway:'lane','cycleway:right':'no'},
    {'cycleway:both':'lane','cycleway:right':'track'},
    {'cycleway:right':'lane','cycleway:right:oneway':'-1'},
    {'cycleway:right':'lane',bicycle:'no'},
  ]){
    const {w,h}=signalWorld(tags);
    assert.equal(w.spawnSignalBike(h),false,JSON.stringify(tags));
    assert.equal(w.agents.length,0);
  }
});

test('scene spawning: backward OSM way direction uses the corresponding mapped cycle lane',()=>{
  const {w,h}=signalWorld({'cycleway:left':'lane','cycleway:left:oneway':'-1'},{reverse:true});
  assert.equal(w.m.segAt(h.stopDist).fwd,false);
  const a=waitingBike(w,h);
  const p=w.agentPose(a).p,s=w.m.line.at(h.stopDist).p;
  assert.ok(p[1]>s[1],'cycling remains on the right of learner travel direction');
  assert.equal(quizContext(w,'signalbike',{h}).actor,a);
});
