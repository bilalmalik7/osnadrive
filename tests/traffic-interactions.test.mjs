import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {buildModel} from '../js/analyze.js';
import {examModel} from '../js/exam.js';
import {World} from '../js/sim.js';
import {inputState} from '../js/practice.js';
import {local,hav} from '../js/geo.js';
import {thoughtFor} from '../js/content.js';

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

test('mapped bus dwells with hazards, signals before pulling out, and announces the departure once',()=>{
  const {m,w}=fixture();
  const stop={id:'bus-stop',type:'bus',dist:110,stopDist:100};
  m.hazards.push(stop);
  assert.equal(w.spawnBusAtStop({...stop,dist:m.total-10}),false,'do not spawn a long bus too close to route end');
  assert.equal(w.spawnBusAtStop(stop),true);
  const bus=w.vehicles.find(v=>v.kind==='bus');
  assert.ok(bus);
  assert.equal(bus.kind,'bus');
  assert.equal(bus.len,10.5);
  assert.equal(bus.wid,2.5);
  assert.equal(bus.hazards,true);

  w.t=7.9;w.ctrlFwd(bus,null);
  assert.equal(bus.leaving,false);
  assert.equal(bus.hazards,true);
  w.t=8;w.ctrlFwd(bus,null);
  assert.equal(bus.leaving,true);
  assert.equal(bus.hazards,false);
  assert.equal(bus.blink,-1,'left indicator starts two seconds before scheduled departure');
  w.t=9.9;w.ctrlFwd(bus,null);
  assert.equal(bus.leaving,true);

  const follower=w.mkVeh('fwd',95,{v:8,len:4.4});
  w.t=10;const held=w.ctrlFwd(bus,null);
  assert.equal(held.tv,0,'bus waits while a nearby vehicle is still moving up behind it');
  assert.equal(bus.busDepartureAt,undefined);
  assert.equal(bus.blink,-1,'indicator remains on while waiting for a safe gap');
  follower.v=0;
  w.t=11;const departing=w.ctrlFwd(bus,null);
  assert.ok(departing.tv>0,'bus pulls out once the follower has yielded');
  assert.equal(bus.busDepartureAt,11);
  w.t=12.6;w.ctrlFwd(bus,null);
  assert.equal(bus.leaving,true);
  w.t=13.6;w.ctrlFwd(bus,null);
  assert.equal(bus.leaving,false);
  assert.equal(bus.blink,0);

  const events=[];
  w.on((type,data)=>events.push({type,data}));
  w.t=12.6;bus.leaving=true;bus.blink=-1;w.ego.d=90;
  w.egoLogic();
  assert.equal(events.filter(x=>x.type==='bus_depart').length,1);
  assert.equal(events.find(x=>x.type==='bus_depart').data.busStopId,stop.id);
  w.egoLogic();
  assert.equal(events.filter(x=>x.type==='bus_depart').length,1);
});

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

test('school child is a smaller, slower simulated walker only at a mapped nearby school zebra',()=>{
  const crossing={type:'node',id:2,lat:j[0],lon:j[1],tags:{highway:'crossing',crossing:'zebra','crossing:markings':'zebra'}};
  const schoolGeometry=[local(j,0,-10,50),local(j,0,10,50),local(j,0,10,70),local(j,0,-10,70),local(j,0,-10,50)]
    .map(([lat,lon])=>({lat,lon}));
  const school={type:'way',id:91,geometry:schoolGeometry,tags:{amenity:'kindergarten',name:'Mapped Kita'}};
  const signPoint=local(j,0,0,5);
  const warning={type:'node',id:92,lat:signPoint[0],lon:signPoint[1],tags:{'traffic_sign:forward':'DE:136;DE:205'}};
  const m=buildModel(routing,{elements:[...osm.elements,crossing,school,warning]},()=>.5);
  const h=m.hazards.find(x=>x.type==='zebra');
  assert.equal(h.schoolSafety.mapped,true);
  assert.equal(h.schoolSafety.siteId,school.id);
  assert.ok(h.schoolSafety.distanceM<100);
  assert.equal(m.childWarningSigns.length,1);
  assert.deepEqual(m.childWarningSigns[0].p,signPoint,'sign visual anchor is the explicit mapped point');

  const w=new World(m,{density:0,manual:true,input:inputState()});
  assert.equal(w.spawnPed(h,6),true);
  const child=w.agents[0];
  assert.equal(child.child,true);
  assert.equal(child.schoolSiteId,school.id);
  assert.ok(child.v>=.9&&child.v<=1.1);
  assert.ok(child.delay>=1.5,'waits at the kerb before beginning to cross');
  assert.match(thoughtFor('approach',{h,schoolChild:true}).think,/simulated child/i);
  assert.doesNotMatch(thoughtFor('approach',{h,schoolChild:false}).think,/simulated child/i);
});

test('school proximity alone creates neither a child crossing nor a child-warning sign',()=>{
  const crossing={type:'node',id:2,lat:j[0],lon:j[1],tags:{highway:'crossing',crossing:'zebra'}};
  const schoolPoint=local(j,0,0,101);
  const school={type:'node',id:91,lat:schoolPoint[0],lon:schoolPoint[1],tags:{amenity:'school'}};
  const nearMissSign={type:'node',id:92,lat:j[0],lon:j[1],tags:{traffic_sign:'DE:136-10'}};
  const m=buildModel(routing,{elements:[...osm.elements,crossing,school,nearMissSign]},()=>.5);
  const h=m.hazards.find(x=>x.type==='zebra');
  assert.equal(h.schoolSafety,undefined);
  assert.deepEqual(m.childWarningSigns,[]);
  const w=new World(m,{density:0,manual:true,input:inputState()});
  assert.equal(w.spawnPed(h,6),true);
  assert.equal(w.agents[0].child,false);
  assert.equal(w.spawnPed({...h,type:'crossing'},6),false,'child and ordinary walkers are not spawned at unmarked crossings');
});

test('mock exam child is explicitly simulated at an existing mapped zebra only',()=>{
  const crossing={type:'node',id:2,lat:j[0],lon:j[1],tags:{highway:'crossing',crossing:'zebra'}};
  const base=buildModel(routing,{elements:[...osm.elements,crossing]},()=>.5);
  const exam=examModel(base),h=exam.hazards.find(x=>x.type==='zebra');
  assert.equal(h.examChild,true);
  assert.equal(h.scenario,true);
  assert.equal(base.hazards.find(x=>x.type==='zebra').examChild,undefined,'the real route remains unchanged');
  const w=new World(exam,{density:1,manual:true,input:inputState()});
  w.ego.d=h.stopDist-30;
  w.spawnLogic(.1);
  assert.equal(w.agents[0].child,true);
  assert.equal(w.agents[0].schoolSiteId,'mock-exam');
  assert.equal(w.spawnPed({...h,type:'crossing'},6),false,'the exercise cannot move to an unmarked crossing');
});

function seeded(seed){let s=seed;return()=>((s=Math.imul(s,1664525)+1013904223>>>0)/2**32);}
// Genuine locally stored pilot routes, no live APIs. High-density seeded
// integration tests cover finite positions, completion and observed gaps.
for(const id of ['neumarkt-westerberg','westerberg-neumarkt']){
  test(`pilot ${id} does not infer a school crossing or DE:136 sign`,()=>{
    const path=new URL(`../data/osnabrueck/routes/${id}.json.gz`,import.meta.url);
    const pack=JSON.parse(gunzipSync(readFileSync(path))),m=buildModel(pack.routing,pack.osm,()=>.5);
    assert.equal(m.hazards.filter(h=>h.schoolSafety).length,0);
    assert.deepEqual(m.childWarningSigns,[]);
  });
  for(const manual of [false,true])test(`real pilot ${id} dense ${manual?'assisted':'guided'} replay`,()=>{
    const path=new URL(`../data/osnabrueck/routes/${id}.json.gz`,import.meta.url);
    const pack=JSON.parse(gunzipSync(readFileSync(path))), oldRandom=Math.random;
    Math.random=seeded(123);
    try{
      const w=new World(buildModel(pack.routing,pack.osm,Math.random),{density:3,manual,input:{...inputState(),cruise:manual}});
      let seenVehicles=0, minGap=Infinity,crossCars=new Set();
      for(let i=0;i<32000&&!w.done;i++){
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
