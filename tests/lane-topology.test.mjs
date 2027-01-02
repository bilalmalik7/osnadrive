import test from 'node:test';
import assert from 'node:assert/strict';
import {laneTopology,laneCenter,cycleLaneLayout} from '../js/road.js';
import {routeCurvature,driverStep,inputState,PracticeScore} from '../js/practice.js';
import {Line,local} from '../js/geo.js';
const seg=(tags,fwd=true)=>({tags,fwd,width:12,lanes:Number(tags.lanes),oneway:tags.oneway==='yes'});
test('mapped directional bus-only lane is not an ordinary learner lane',()=>{
 const s=seg({lanes:'3',oneway:'yes','bus:lanes':'||designated','motor_vehicle:lanes':'yes|yes|no'});
 const t=laneTopology(s);assert.equal(t.explicit,true);assert.equal(t.ambiguous,false);
 assert.equal(t.slots.at(-1).kind,'bus');assert.equal(t.slots.at(-1).eligible,false);
 assert.ok(laneCenter(s)<t.slots.at(-1).left);
});
test('explicit turn-only assignments select a compatible learner lane',()=>{
 const s=seg({lanes:'2',oneway:'yes','turn:lanes':'left|through;right'});
 assert.equal(laneCenter(s,false,'left'),laneTopology(s).slots[0].center);
 assert.equal(laneCenter(s,false,'right'),laneTopology(s).slots[1].center);
});
test('malformed lane arrays are marked ambiguous rather than assigned to random lanes',()=>{
 const s=seg({lanes:'2',oneway:'yes','turn:lanes':'left|through|right'});
 assert.equal(laneTopology(s).ambiguous,true);
 assert.ok(laneTopology(s).issues.length);
});
test('explicit bike slots not counted twice when also tagged as side lane',()=>{
 const s=seg({lanes:'2',oneway:'yes','bicycle:lanes':'yes|yes|designated','motor_vehicle:lanes':'yes|yes|no','cycleway:right':'lane'});
 const l=cycleLaneLayout(s);assert.equal(l.slots.filter(s=>s.kind==='bike').length,1);assert.equal(l.slots.length,3);assert.ok(l.right);assert.equal(l.right.center,l.slots.at(-1).center);
});
test('route curvature uses mapped geometry and affects actual manual tire grip',()=>{
 const a=[52.27,8.04],b=local(a,0,20,0),c=local(b,90,20,0),line=new Line([a,b,c]);
 const m={line,segAt:()=>({matched:true})},d=line.cum[1];const k=routeCurvature(m,d);
 assert.ok(k>.08&&k<.35);assert.equal(routeCurvature({...m,segAt:()=>({matched:false})},d),0);
 const s=seg({lanes:'2',oneway:'yes'}),v={v:16,wid:1.82,lat:laneCenter(s)};driverStep(v,{...inputState(),throttle:true},.04,s,cycleLaneLayout(s),k);
 assert.equal(v.gripLimited,true);assert.ok(v.tractionUtilization<=1);
});
test('observation score sequence requires correct mirror, signal then shoulder',()=>{
 const turn={id:'x',dist:35,dir:'right',type:'turn'},events=[],world={t:0,input:{signal:0},ego:{d:10,len:4,v:3,blink:0},m:{turns:[turn],hazards:[],segAt:()=>({matched:true}),limitAt:()=>30},emit:(t,d)=>events.push([t,d])};
 const p=new PracticeScore(()=>{},{observations:true});assert.equal(p.observe(world,'mirrorRight'),true);world.input.signal=1;world.ego.d=20;world.ego.blink=1;world.t=2;
 assert.equal(p.observe(world,'shoulderRight'),true);world.ego.d=34;world.t=4;p.monitor(world,32,.04,{});
 assert.ok(p.completed.has('turn-x-observations'));assert.ok(!p.violations.some(v=>v.message.includes('shoulder')));
});
