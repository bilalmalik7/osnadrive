import test from 'node:test';
import assert from 'node:assert/strict';
import { quizContext } from '../js/quiz-context.js';
import { thoughtFor, QUIZ, RULES } from '../js/content.js';
import { Line, local, move } from '../js/geo.js';

const origin=[52.27,8.05], line=new Line([origin,move(origin,0,240)]);
const mapped={matched:true,oneway:false,limit:50,speedMapped:true,tags:{highway:'residential'}};
const junctionP=line.at(100).p;
const rightArm={brg:90,path:[junctionP,move(junctionP,90,35)],inflow:true,rel:90};
const leftArm={brg:270,path:[junctionP,move(junctionP,270,35)],inflow:true,rel:-90};
const j={p:junctionP,dist:100,side:[rightArm,leftArm],rightArm};
const hazard=(type,extra={})=>({id:'h',type,dist:100,stopDist:97,j,...extra});
const turn=(dir='right')=>({id:'t',type:'turn',dir,dist:100,p:junctionP});
function fixture({h=hazard('stop'),t=turn(),seg=mapped,d=75,speed=10,agents=[],vehicles=[],state='green'}={}){
  const ego={d,v:speed,len:4,lane:'ego'};
  const w={
    m:{line,hazards:[h],turns:[t],segAt:typeof seg==='function'?seg:()=>seg,oneway:d=>Boolean((typeof seg==='function'?seg(d):seg).oneway)},
    ego,agents,vehicles:[ego,...vehicles],t:10,
    sig:()=>state,busy:h=>agents.some(a=>a.hz===h.id&&a.s<a.passS),
    pose:v=>({p:line.at(v.d).p,h:0}),
    agentPose:a=>({p:a.pos||local(line.at((a.routeStart||0)+a.s).p,0,0,3),h:0}),
  };
  return w;
}
const ev=h=>({h,state:'green',busy:false});
const action=(w,k,e=w.m.hazards[0])=>quizContext(w,k,e);
const carAt=(arm=rightArm)=>({id:11,kind:'car',hz:'h',s:10,L:60,passS:45,v:8,armBrg:arm.brg,pos:move(junctionP,arm.brg,8),path:new Line([arm.path.at(-1),junctionP,move(junctionP,180,25)])});
const bike=(extra={})=>({id:12,kind:'bike',hz:'t',routeStart:80,s:0,L:50,passS:24,v:5,straightThrough:true,...extra});
const pedestrian=(extra={})=>({id:13,kind:'ped',hz:'h',s:0,L:8,passS:7,v:1,delay:1,pos:local(junctionP,0,0,4),...extra});

test('right-turn coaching does not prescribe walking pace as a general rule',()=>{
  const coaching=thoughtFor('turn',{dir:'right'});
  assert.match(coaching.think,/signal right in time.*slow down.*shoulder-check/);
  assert.doesNotMatch(coaching.think,/walking pace/i);
  assert.match(coaching.rule,/cyclists travelling in the same direction alongside/);
  assert.match(coaching.rule,/pedestrians crossing the road you are entering.*stop if needed.*§9\(3\) StVO/);
  assert.doesNotMatch(coaching.rule,/cyclists and pedestrians going straight go first/i);
  assert.match(QUIZ.right.why,/alongside in the same direction/);
  assert.match(RULES.find(([title])=>title==='Turning right')[1],/cyclists travelling alongside in the same direction.*pedestrians crossing.*stop if needed.*§9\(3\) StVO/);
  const left=thoughtFor('turn',{dir:'left'});
  assert.match(left.rule,/Yield to oncoming traffic.*pedestrians crossing the road you are entering and stop if needed.*§9\(3\) StVO/);
  assert.doesNotMatch(left.rule,/give way to pedestrians|pedestrians have priority/i);
  assert.match(RULES.find(([title])=>title==='Turning left')[1],/oncoming traffic.*pedestrians crossing.*stop if needed.*§9\(3\) StVO/);
});

test('unmarked crossing coaching avoids saying pedestrians must wait',()=>{
  const coaching=thoughtFor('approach',{h:hazard('crossing')});
  assert.match(coaching.rule,/no zebra-crossing priority/);
  assert.match(coaching.rule,/take particular care and stop if needed/);
  assert.doesNotMatch(coaching.rule,/pedestrians must wait/i);
});

test('right-turn quiz waits for the actual nearby straight-through cyclist on this turn',()=>{
  let w=fixture();assert.equal(action(w,'right',w.m.turns[0]).ready,false);
  const a=bike();w.agents.push(a);
  assert.equal(action(w,'right',w.m.turns[0]).ready,true);
  assert.equal(action(w,'right',w.m.turns[0]).actor,a);
  for(const a2 of [bike({hz:'another-turn'}),bike({straightThrough:false}),bike({s:30}),bike({routeStart:10}),bike({visible:false})]){
    w=fixture({agents:[a2]}); assert.equal(action(w,'right',w.m.turns[0]).ready,false);
  }
  w=fixture({agents:[a],seg:{...mapped,matched:false}});
  assert.equal(action(w,'right',w.m.turns[0]).ready,false);
});

test('left-turn quiz needs nearby oncoming traffic on the mapped two-way approach',()=>{
  const onc={id:5,lane:'onc',v:8,d:116};
  let w=fixture({t:turn('left'),vehicles:[onc]});
  assert.equal(action(w,'left',w.m.turns[0]).actor,onc);
  w=fixture({t:turn('left'),vehicles:[{...onc,d:180}]});
  assert.equal(action(w,'left',w.m.turns[0]).ready,false);
  w=fixture({t:turn('left'),vehicles:[onc],seg:{...mapped,oneway:true}});
  assert.equal(action(w,'left',w.m.turns[0]).ready,false);
});

test('zebra prompt needs a real active pedestrian at the crossing',()=>{
  const h=hazard('zebra'), p=pedestrian();
  let w=fixture({h,agents:[p]});assert.equal(action(w,'zebra',ev(h)).actor,p);
  for(const a of [pedestrian({hz:'other'}),pedestrian({s:8}),pedestrian({pos:move(junctionP,90,25)}),pedestrian({visible:false})]){
    w=fixture({h,agents:[a]});assert.equal(action(w,'zebra',ev(h)).ready,false);
  }
  w=fixture({h:{...h,scenario:true},agents:[p]});
  assert.equal(action(w,'zebra',ev(w.m.hazards[0])).ready,false);
});

test('school-crossing quiz requires the mapped child actor at that exact zebra',()=>{
  const h=hazard('zebra',{schoolSafety:{mapped:true,siteId:91}});
  const child=pedestrian({child:true,schoolSiteId:91});
  let w=fixture({h,agents:[child]});
  assert.equal(action(w,'child_zebra',ev(h)).actor,child);
  assert.match(QUIZ.child_zebra.why,/priority at a zebra crossing/);
  assert.equal(action(w,'zebra',ev(h)).ready,true);
  for(const other of [
    pedestrian(),
    pedestrian({child:true,schoolSiteId:92}),
    pedestrian({child:true,schoolSiteId:91,s:8}),
  ]){
    w=fixture({h,agents:[other]});
    assert.equal(action(w,'child_zebra',ev(h)).ready,false);
  }
  assert.equal(action(w,'child_zebra',ev(hazard('zebra'))).ready,false);
});

test('yellow question reads live light state and needs an actual close call at roughly 50 km/h',()=>{
  const h=hazard('signal',{sig:{G:20,Y:3,R:20,RY:1.5,off:0}});
  let w=fixture({h,state:'yellow',d:87,speed:50/3.6});
  assert.equal(action(w,'signal',ev(h)).actor,h);
  w=fixture({h,state:'red',d:87,speed:50/3.6});
  assert.equal(action(w,'signal',{h,state:'yellow'}).ready,false,'stale event state');
  w=fixture({h,state:'yellow',d:50,speed:50/3.6});
  assert.equal(action(w,'signal',ev(h)).ready,false,'not a close call');
  w=fixture({h,state:'yellow',d:87,speed:20/3.6});
  assert.equal(action(w,'signal',ev(h)).ready,false,'wrong speed');
  w=fixture({h:{...h,scenario:true},state:'yellow',d:87,speed:50/3.6});
  assert.equal(action(w,'signal',ev(w.m.hazards[0])).ready,false,'fictional signal');
});

test('pedestrian light question needs actual red and nobody crossing',()=>{
  const h=hazard('pedsignal',{sig:{G:20,Y:3,R:20,RY:1.5,off:0}});
  assert.equal(action(fixture({h,state:'red'}),'pedsignal',ev(h)).ready,true);
  assert.equal(action(fixture({h,state:'green'}),'pedsignal',{h,state:'red'}).ready,false);
  assert.equal(action(fixture({h,state:'red',agents:[pedestrian()]}),'pedsignal',ev(h)).ready,false);
});

test('right-before-left requires traffic from actual right-hand mapped arm, not an arbitrary car',()=>{
  const h=hazard('rvl');
  assert.equal(action(fixture({h,agents:[carAt(rightArm)]}),'rvl',ev(h)).ready,true);
  assert.equal(action(fixture({h,agents:[carAt(leftArm)]}),'rvl',ev(h)).ready,false);
  assert.equal(action(fixture({h:{...h,inferred:true},agents:[carAt(rightArm)]}),'rvl',ev(h)).ready,false);
  assert.equal(action(fixture({h:{...h,j:{...j,controlled:true}},agents:[carAt(rightArm)]}),'rvl',ev(h)).ready,false);
  assert.equal(action(fixture({h:{...h,j:null},agents:[carAt(rightArm)]}),'rvl',ev(h)).ready,false);
});

test('give-way sign must be tagged and have a live crossing car on a mapped arm',()=>{
  const h=hazard('give_way');
  assert.equal(action(fixture({h,agents:[carAt(rightArm)]}),'give_way',ev(h)).ready,true);
  assert.equal(action(fixture({h,agents:[] }),'give_way',ev(h)).ready,false);
  assert.equal(action(fixture({h:{...h,inferred:true},agents:[carAt(rightArm)]}),'give_way',ev(h)).ready,false);
  assert.equal(action(fixture({h,agents:[{...carAt(rightArm),s:50}]}),'give_way',ev(h)).ready,false);
});

test('general questions require actual mapped context, not merely a generic speed value',()=>{
  const h=hazard('stop');
  assert.equal(action(fixture({h}),'stop',ev(h)).ready,true);
  assert.equal(action(fixture({h,agents:[carAt(rightArm)]}),'stop',ev(h)).ready,false);
  const zone={...mapped,limit:30,tags:{'zone:maxspeed':'DE:30'}}, simple={...mapped,limit:30,tags:{maxspeed:'30'}};
  assert.equal(action(fixture({seg:zone}),'limit30',{lim:30}).ready,true);
  assert.equal(action(fixture({seg:simple}),'limit30',{lim:30}).ready,false);
  assert.equal(action(fixture({seg:{...zone,scenarioLimit:true}}),'limit30',{lim:30}).ready,false);
  assert.equal(action(fixture({seg:{...mapped,living:true}}),'living',{living:true}).ready,true);
  assert.equal(action(fixture({seg:{...mapped,living:false}}),'living',{living:true}).ready,false);
});

test('level-crossing question appears during a real simulated closure only',()=>{
  const h=hazard('rail',{closedUntil:20});
  assert.equal(action(fixture({h}),'rail',ev(h)).ready,true);
  const open={...h,closedUntil:5};assert.equal(action(fixture({h:open}),'rail',ev(open)).ready,false);
});

test('bus departure quiz requires a live indicating bus at a mapped stop',()=>{
  const h=hazard('bus'),bus={id:19,kind:'bus',busStopId:h.id,lane:'fwd',d:104,v:0,leaving:true,blink:-1};
  const w=fixture({h,agents:[]});
  w.vehicles.push(bus);
  assert.equal(action(w,'bus_depart',{busStopId:h.id}).actor,bus);
  for(const candidate of [{...bus,leaving:false},{...bus,blink:0},{...bus,busStopId:'other'}]){
    w.vehicles=[w.ego,candidate];
    assert.equal(action(w,'bus_depart',{busStopId:h.id}).ready,false);
  }
  w.vehicles=[w.ego,bus];w.m.hazards[0]={...h,inferred:true};
  assert.equal(action(w,'bus_depart',{busStopId:h.id}).ready,false);
});

test('event objects cannot authorize a phantom hazard not found in current map model',()=>{
  const w=fixture({h:hazard('stop')});
  assert.equal(action(w,'zebra',ev(hazard('zebra'))).ready,false);
  assert.equal(action(w,'stop',{h:{...w.m.hazards[0],id:'missing'}}).ready,false);
});

test('red-signal cycling question requires the actual cyclist waiting at this particular red signal',()=>{
 const h=hazard('signal',{sig:{G:20,Y:3,R:20,RY:1.5,off:0}});
 const a=bike({hz:h.id,signalId:h.id,routeStart:67,s:30,stopS:30,passS:40,L:55});
 assert.equal(action(fixture({h,state:'red',agents:[a]}),'signalbike',ev(h)).actor,a);
 assert.equal(action(fixture({h,state:'red',agents:[]}),'signalbike',ev(h)).ready,false);
 assert.equal(action(fixture({h,state:'green',agents:[a]}),'signalbike',ev(h)).ready,false);
 assert.equal(action(fixture({h,state:'red',agents:[{...a,s:5}]}),'signalbike',ev(h)).ready,false);
 assert.equal(action(fixture({h,state:'red'}),'redsignal',ev(h)).ready,true);
});

test('right-turn question distinguishes cyclist ahead in shared lane from cyclist on the right',()=>{
 const ahead=bike({sharesMotorLane:true,pos:line.at(80).p});
 let w=fixture({agents:[ahead]});
 assert.match(action(w,'right',w.m.turns[0]).reason,/ahead/);
 w=fixture({agents:[bike({sharesMotorLane:true,routeStart:74})]});
 assert.equal(action(w,'right',w.m.turns[0]).ready,false);
 w=fixture({agents:[bike({pos:local(line.at(80).p,0,0,-2)})]});
 assert.equal(action(w,'right',w.m.turns[0]).ready,false);
});
