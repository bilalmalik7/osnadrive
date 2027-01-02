import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {buildModel} from '../js/analyze.js';
import {World} from '../js/sim.js';
import {inputState} from '../js/practice.js';
import {local,hav} from '../js/geo.js';

// Synthetic geometry for isolated scheduling tests. Not survey/field claims.
const origin=[52.27,8.04], j=local(origin,0,100,0), end=local(j,0,150,0);
const coords=[origin,j,end];
const routing={routes:[{geometry:{coordinates:coords.map(p=>p.slice().reverse())},duration:40,legs:[{annotation:{nodes:[1,2,3]},steps:[{distance:250,name:'Synthetic road',maneuver:{type:'depart'}},{distance:0,maneuver:{type:'arrive',location:end.slice().reverse()}}]}]}]};
const osm={elements:[{type:'way',id:10,tags:{highway:'residential',width:'8',maxspeed:'30',lanes:'2'},nodes:[1,2,3],geometry:coords.map(([lat,lon])=>({lat,lon}))}]};
function fixture(opts={}){
  const m=buildModel(routing,osm,()=>.5), w=new World(m,{density:0,manual:true,input:inputState(),...opts});
  const east={brg:90,path:[j,local(j,90,55,0)],inflow:true,outflow:true,carAllowed:true};
  const west={brg:270,path:[j,local(j,270,55,0)],inflow:true,outflow:true,carAllowed:true};
  const h={id:'signal',type:'signal',dist:m.line.cum[1],stopDist:m.line.cum[1]-10,inBrg:0,j:{dist:m.line.cum[1],p:j,side:[east,west]},sig:{G:10,Y:3,R:20,RY:2,off:15}};
  m.hazards=[h];
  return {m,w,h,east,west};
}

test('cross traffic requires a lawful mapped outgoing arm and reserves the junction',()=>{
  const {w,h,west}=fixture();
  west.outflow=false;
  assert.equal(w.spawnCross(h,90,{v:10}),false,'cannot run wrong way into the opposite arm');
  assert.equal(w.agents.length,0);
  west.outflow=true;
  assert.equal(w.spawnCross(h,90,{v:10}),true);
  assert.equal(w.spawnCross(h,270,{v:10}),false,'opposite approaching vehicles cannot get conflicting reservations');
  assert.equal(w.agents.length,1);
  const a=w.agents[0];
  assert.ok(a.entryS>0&&a.entryS<a.passS&&a.passS<a.L);
  assert.ok(hav(a.path.at(a.L).p,local(j,270,40,0))<.2,'uses real exit path');
});

test('cross traffic will not spawn at end of red or enter on green, then can cross the next red',()=>{
  const {w,h}=fixture();
  w.t=17.7; // phase red, <.3 sec remains
  assert.equal(w.sig(h),'red');
  assert.equal(w.spawnCross(h,90,{v:10}),false);
  w.t=0;
  assert.equal(w.spawnCross(h,90,{v:10}),true);
  const a=w.agents[0];
  a.s=a.entryS-.1;
  w.t=20;
  assert.equal(w.sig(h),'green');
  for(let i=0;i<5;i++)w.step(.04);
  assert.ok(Math.abs(a.s-a.entryS)<.01,'holds before intersection');
  assert.equal(a.motionV,0);
  assert.equal(w.busy(h),false,'held cross-street traffic never traps green traffic');
  w.t=35;
  for(let i=0;i<150&&a.s<a.passS;i++)w.step(.04);
  assert.ok(a.s>=a.passS,'resumes on next permitted red interval');
});

test('cross car waits when a route vehicle is already inside the junction',()=>{
  const {w,h}=fixture();
  assert.ok(w.spawnCross(h,90,{v:10}));
  const a=w.agents[0]; a.s=a.entryS-.1;
  w.ego.d=h.dist;w.ego.v=0;
  w.step(.04);
  assert.ok(a.s<=a.entryS);
  w.ego.d=h.dist+30;
  w.step(.04);
  assert.ok(a.s>a.entryS);
});

test('following guard prevents bumper overlap when braking would otherwise be too late',()=>{
  const {w,m}=fixture({manual:false});
  m.hazards=[];w.holdUntil=0;
  w.ego.d=30;w.ego.v=20;w.ego.len=4.4;
  const leader=w.mkVeh('fwd',39,{v:0,len:4.4});
  const opposite=w.mkVeh('onc',170,{v:20,len:4.4});
  const oppositeLeader=w.mkVeh('onc',161,{v:0,len:4.4});
  w.step(.5);
  assert.ok(leader.d-w.ego.d-(leader.len+w.ego.len)/2>=1.59);
  assert.ok(opposite.d-oppositeLeader.d-(opposite.len+oppositeLeader.len)/2>=1.59);
  assert.equal(w.ego.v,0);assert.equal(opposite.v,0);
});

function seeded(seed){let s=seed;return()=>((s=Math.imul(s,1664525)+1013904223>>>0)/2**32);}
// Genuine locally stored pilot routes, no live APIs. High-density seeded
// integration tests cover finite positions, completion and observed gaps.
for(const id of ['neumarkt-westerberg','westerberg-neumarkt']){
  for(const manual of [false,true])test(`real pilot ${id} dense ${manual?'assisted':'guided'} replay`,()=>{
    const path=new URL(`../data/osnabrueck/routes/${id}.json.gz`,import.meta.url);
    const pack=JSON.parse(gunzipSync(readFileSync(path))), oldRandom=Math.random;
    Math.random=seeded(123);
    try{
      const w=new World(buildModel(pack.routing,pack.osm,Math.random),{density:3,manual,input:{...inputState(),cruise:manual}});
      let seenVehicles=0, minGap=Infinity,crossCars=new Set();
      for(let i=0;i<30000&&!w.done;i++){
        const prev=new Map(w.agents.map(a=>[a.id,a.s]));w.step(.04);
        assert.ok(Number.isFinite(w.ego.d)&&Number.isFinite(w.ego.v));
        seenVehicles=Math.max(seenVehicles,w.vehicles.length);
        for(const lane of ['fwd','onc']){
          const vs=w.vehicles.filter(v=>lane==='fwd'?v.lane!=='onc':v.lane==='onc').sort((a,b)=>a.d-b.d);
          for(let k=1;k<vs.length;k++)minGap=Math.min(minGap,vs[k].d-vs[k-1].d-(vs[k].len+vs[k-1].len)/2);
        }
        const cars=w.agents.filter(a=>a.kind==='car');
        for(let x=0;x<cars.length;x++){
          const a=cars[x];crossCars.add(a.id);
          if(a.crossSignal&&(prev.get(a.id)??0)<=a.entryS&&a.s>a.entryS){
            assert.equal(w.sig(w.m.hazards.find(h=>h.id===a.hz)),'red','cross car never enters when learner signal not red');
          }
          for(let y=x+1;y<cars.length;y++)assert.ok(hav(w.agentPose(a).p,w.agentPose(cars[y]).p)>=2.5,'no overlapping cross-car centers');
        }
      }
      assert.equal(w.done,true,'should complete without deadlocks');
      assert.ok(seenVehicles>5,'meaningful traffic density');
      assert.ok(crossCars.size>0,'actual scheduled cross traffic observed');
      assert.ok(minGap>0,'same-direction bumpers do not overlap');
    }finally{Math.random=oldRandom;}
  });
}
