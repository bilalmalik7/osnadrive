// Contextual teaching questions. A quiz is allowed only when its visual
// premise is backed by the current world, not just by a planned route event.
// This checks map/actor state, never fabricates traffic or changes the world.
// A renderer may still have occlusion/frustum issues; the caller must render
// the current scene before pausing/opening a quiz.
import { hav, bearing, angDiff } from './geo.js';

const reject = reason => ({ready:false, reason, actor:null});
const accept = (reason, actor=null) => ({ready:true, reason, actor});
const finite = Number.isFinite;
const validPoint = p => Array.isArray(p) && p.length===2 && p.every(finite);
const mapped = s => Boolean(s?.matched === true) && !s.scenarioLimit;
const roadAt = (m, d) => finite(d) && typeof m.segAt==='function' ? m.segAt(d) : null;
const mappedRoad = (m,d) => mapped(roadAt(m,d));
const frontOf = e => e.d + (finite(e.len)?e.len/2:0);
const routeDistance = a => finite(a.routeStart)&&finite(a.s)?a.routeStart+a.s:finite(a.d)?a.d:null;
const actualAgent = a => a && !a.hidden && a.visible!==false && finite(a.s) && finite(a.L) && a.s>=0 && a.s<a.L && (!finite(a.passS)||a.s<a.passS);
const actualVehicle = v => v && !v.hidden && v.visible!==false && finite(v.d) && finite(v.v);

function actorPosition(world,a){
  try{
    const p=(a.lane?world.pose?.(a):world.agentPose?.(a))?.p;
    if(validPoint(p)) return p;
  }catch{ /* A temporarily unrenderable actor must not authorize a quiz. */ }
  return null;
}
function closeActor(world, a, max=48){
  const ep=actorPosition(world,world.ego), ap=actorPosition(world,a);
  return Boolean(ep&&ap&&hav(ep,ap)<=max);
}
function usableArm(a){return Boolean(a?.inflow&&Array.isArray(a.path)&&a.path.length>=2&&a.path.every(validPoint)&&finite(a.brg));}

function armForActor(h,a){
  const j=h.j;
  if(!j)return null;
  const arms=(j.side||[]).filter(usableArm);
  if(usableArm(j.rightArm)&&!arms.includes(j.rightArm))arms.push(j.rightArm);
  if(!arms.length)return null;
  // Prefer provenance captured when spawning the actor. Legacy agent paths
  // begin on the inbound arm, so a coordinate-derived bearing is safe as a
  // fallback; no role is assigned just because a car has a matching hazard ID.
  const p0=a.path?.c?.[0];
  const brg=finite(a.armBrg)?a.armBrg:validPoint(j.p)&&validPoint(p0)&&hav(j.p,p0)>1 ? bearing(j.p,p0) : null;
  if(!finite(brg))return null;
  const sorted=arms.slice().sort((x,y)=>Math.abs(angDiff(x.brg,brg))-Math.abs(angDiff(y.brg,brg)));
  return Math.abs(angDiff(sorted[0].brg,brg))<=35?sorted[0]:null;
}
function approachingCars(world,h){
  return (world.agents||[]).filter(a=>a.kind==='car'&&a.hz===h.id&&actualAgent(a)&&finite(a.v)&&a.v>.3&&closeActor(world,a,55));
}
function pedAt(world,h){
  return (world.agents||[]).find(a=>{
    if(a.kind!=='ped'||a.hz!==h.id||!actualAgent(a)||!closeActor(world,a,45))return false;
    const pos=actorPosition(world,a);
    let crossing;
    try{crossing=world.m.line?.at(h.dist)?.p;}catch{}
    // A crossing walker must be physically near the mapped crossing, not
    // merely share a hazard id. Delay at the curb counts as visible waiting.
    return Boolean(pos&&validPoint(crossing)&&hav(pos,crossing)<=12);
  })||null;
}
function hazardFrom(m,event,key){
  const proposed=event?.h || event;
  if(proposed?.id===undefined||!Array.isArray(m.hazards))return null;
  const type=['redsignal','signalbike'].includes(key)?'signal':key==='child_zebra'?'zebra':key;
  return m.hazards.find(h=>h.id===proposed.id&&h.type===type)||null;
}
function turnFrom(m,event,key){
  const proposed=event?.turn || event;
  if(proposed?.id===undefined||!Array.isArray(m.turns))return null;
  return m.turns.find(t=>t.id===proposed.id&&t.dir===key)||null;
}
function signalState(world,h){
  // Read authoritative simulated state, never trust an earlier event snapshot.
  if(!h.sig||typeof world.sig!=='function')return null;
  try{return world.sig(h);}catch{return null;}
}

/**
 * @param {object} world current World instance
 * @param {string} key key from content.QUIZ
 * @param {object} event original approach, turn or limit payload
 * @returns {{ready:boolean, reason:string, actor:object|null}}
 */
export function quizContext(world,key,event={}){
  const m=world?.m,e=world?.ego;
  if(!m||!e||!finite(e.d)||!finite(e.v))return reject('Driving scene unavailable');

  if(key==='limit30'||key==='living'){
    const s=roadAt(m,e.d);
    if(!mapped(s))return reject('Speed-rule source is unmapped or fictional');
    if(key==='living')return s.living===true ? accept('Mapped play street',s) : reject('Not on a mapped play street');
    const tags=s.tags||{}, zone=[tags['zone:maxspeed'],tags['maxspeed:type'],tags['source:maxspeed'],tags['zone:traffic']].some(v=>typeof v==='string'&&(/zone.*30|30.*zone/i.test(v)));
    // A point speed restriction does not establish a Tempo-30 zone.
    // zone:maxspeed=DE:30 is a valid explicit zone without the word "zone".
    const zoneMax=typeof tags['zone:maxspeed']==='string'&&/(^|\D)30(\D|$)/.test(tags['zone:maxspeed']);
    if(s.limit!==30||!s.speedMapped||!(zone||zoneMax))return reject('A mapped Tempo-30 zone is required');
    return accept('Mapped Tempo-30 zone',s);
  }

  if(key==='bus_depart'){
    const h=(m.hazards||[]).find(x=>x.type==='bus'&&x.id===event?.busStopId);
    if(!h||h.inferred||!mappedRoad(m,h.dist))return reject('Bus stop is not mapped');
    const bus=(world.vehicles||[]).find(v=>v.kind==='bus'&&v.busStopId===h.id&&v.leaving&&v.blink<0
      &&actualVehicle(v)&&v.d>e.d&&closeActor(world,v,50));
    return bus?accept('Live bus indicating to leave a mapped stop',bus):reject('No bus indicating to leave nearby');
  }

  if(key==='left'||key==='right'){
    const t=turnFrom(m,event,key);
    if(!t||!finite(t.dist)||t.slight||['continue','new name','notification','merge'].includes(t.type))return reject('No mapped turning manoeuvre');
    const gap=t.dist-frontOf(e);
    if(gap<0||gap>42)return reject('Turn is not yet in the nearby scene');
    if(!mappedRoad(m,t.dist-4)||!mappedRoad(m,t.dist+4))return reject('Turning roads are not mapped');
    if(key==='right'){
      const bike=(world.agents||[]).find(a=>{
        if(a.kind!=='bike'||a.straightThrough!==true||a.hz!==t.id||!actualAgent(a)||!finite(a.v)||a.v<.5||!closeActor(world,a,36))return false;
        const d=routeDistance(a);
        if(finite(d)){
          if(d<t.dist-40||d>t.dist+2||d-e.d<-12)return false;
          // A cyclist sharing the motor lane is ahead, not necessarily beside
          // the learner; require separation and use the distinct question text.
          if(a.sharesMotorLane)return d-e.d>(e.len??4)/2+1;
          const pos=actorPosition(world,a), at=m.line?.at(d);
          if(!pos||!validPoint(at?.p)||!finite(at.brg))return false;
          const lateral=Math.sin(angDiff(at.brg,bearing(at.p,pos))*Math.PI/180)*hav(at.p,pos);
          return lateral>(e.lat??0)+.35;
        }
        // A straight-through path is eligible when its actor is still at
        // the conflict point. Spawning must explicitly confirm a mapped straight-through path.
        const pos=actorPosition(world,a), turn=t.p||m.line?.at(t.dist)?.p;
        return Boolean(pos&&validPoint(turn)&&hav(pos,turn)<=28);
      });
      return bike?accept(bike.sharesMotorLane?'Live cyclist ahead at this turn':'Live cyclist on the right at this turn',bike):reject('No nearby cyclist at this turn');
    }
    const before=roadAt(m,t.dist-4);
    if(before.oneway||m.oneway?.(t.dist-4)===true)return reject('Approach has no mapped opposing lane');
    // Tagged road approach must be two-way, not simply assumed.
    // Explicit, mapped cross-arm oncoming scenarios can be renderer agents.
    const agent=(world.agents||[]).find(a=>a.kind==='car'&&a.hz===t.id&&a.approach==='oncoming'&&actualAgent(a)&&a.v>.3&&closeActor(world,a,50));
    if(agent)return accept('Mapped oncoming car at left-turn conflict',agent);
    const oncoming=(world.vehicles||[]).find(v=>v!==e&&v.lane==='onc'&&actualVehicle(v)&&v.v>.3&&v.d>=t.dist-4&&v.d<=t.dist+50&&mappedRoad(m,v.d)&&!roadAt(m,v.d).oneway&&closeActor(world,v,52));
    return oncoming?accept('Live oncoming car near left turn',oncoming):reject('No nearby oncoming car at this turn');
  }

  const h=hazardFrom(m,event,key);
  if(!h||h.scenario||h.synthetic||!finite(h.stopDist)||!finite(h.dist))return reject('Hazard is not a mapped road feature');
  const gap=h.stopDist-frontOf(e);
  if(gap<-0.35||gap>55)return reject('Hazard is outside the nearby driving scene');
  if(!mappedRoad(m,h.stopDist)&&!mappedRoad(m,h.dist))return reject('Hazard road is unmapped');

  switch(key){
    case 'signal':{
      if(h.inferred||signalState(world,h)!=='yellow')return reject('The simulated light is not yellow');
      const kmh=e.v*3.6;
      if(kmh<45||kmh>55||gap<0||gap>e.v*e.v/(2*3.5)+.5)return reject('The 50 km/h close-call yellow-light scenario is not present');
      return accept('Actual yellow signal and short stopping distance',h);
    }
    case 'redsignal':
      return !h.inferred&&signalState(world,h)==='red' ? accept('Actual red signal',h):reject('Signal is not red');
    case 'signalbike':{
      if(h.inferred||signalState(world,h)!=='red')return reject('Signal is not red');
      const bike=(world.agents||[]).find(a=>{
        if(a.kind!=='bike'||a.signalId!==h.id||!actualAgent(a)||!finite(a.stopS)||Math.abs(a.s-a.stopS)>.3||!closeActor(world,a,38))return false;
        const pos=actorPosition(world,a), stop=m.line?.at(h.stopDist);
        if(!pos||!validPoint(stop?.p)||!finite(stop.brg))return false;
        const lateral=Math.sin(angDiff(stop.brg,bearing(stop.p,pos))*Math.PI/180)*hav(stop.p,pos);
        const projected=m.line.project(pos,Math.max(6,(roadAt(m,h.stopDist)?.width||6)/2+1));
        return finite(projected)&&Math.abs(projected-h.stopDist)<=5&&lateral>.25;
      });
      return bike?accept('Live cyclist waiting at this red signal',bike):reject('No cyclist waiting beside the signal');
    }
    case 'pedsignal':
      if(h.inferred||signalState(world,h)!=='red')return reject('Pedestrian-crossing light is not red for the driver');
      if(pedAt(world,h)||world.busy?.(h)===true)return reject('Crossing is not empty');
      return accept('Actual red signal at an empty pedestrian crossing',h);
    case 'zebra':{
      if(h.inferred)return reject('Zebra marking is not mapped');
      const ped=pedAt(world,h);
      return ped?accept('Live pedestrian waiting or crossing at the zebra',ped):reject('No pedestrian at this zebra');
    }
    case 'child_zebra':{
      if(h.inferred||!h.schoolSafety?.mapped)return reject('Mapped school zebra is not present');
      const ped=pedAt(world,h);
      return ped?.child===true&&ped.schoolSiteId===h.schoolSafety.siteId
        ?accept('Live simulated child at the mapped school zebra',ped):reject('No child waiting or crossing at this school zebra');
    }
    case 'rvl':{
      const j=h.j, right=j?.rightArm;
      if(h.inferred||!usableArm(right)||j.controlled||j.signed||roadAt(m,h.stopDist)?.tags?.priority_road==='designated')return reject('No known unsigned junction with a mapped right-hand inbound arm');
      const a=approachingCars(world,h).find(a=>{
        const arm=armForActor(h,a);
        return arm&&Math.abs(angDiff(right.brg,arm.brg))<=25;
      });
      return a?accept('Live priority traffic from the mapped right-hand junction arm',a):reject('No car approaching from the right');
    }
    case 'give_way':{
      if(h.inferred||!h.j?.side?.some(usableArm))return reject('No tagged give-way sign and mapped crossing junction');
      const a=approachingCars(world,h).find(a=>armForActor(h,a));
      return a?accept('Tagged give-way sign with live crossing traffic',a):reject('No nearby car on a crossing junction arm');
    }
    case 'stop':{
      if(h.inferred)return reject('STOP sign is not mapped');
      if(world.busy?.(h)===true||approachingCars(world,h).length)return reject('The crossing road is not empty');
      if((world.vehicles||[]).some(v=>v!==e&&actualVehicle(v)&&v.d>=e.d-5&&v.d<=h.dist+12&&closeActor(world,v,40)))return reject('The road is not empty');
      return accept('Mapped STOP sign on an empty road',h);
    }
    case 'bus':{
      const bus=(world.vehicles||[]).find(v=>v.kind==='bus'&&v.busStopId===h.id&&v.hazards
        &&actualVehicle(v)&&v.d>e.d&&closeActor(world,v,50));
      return bus?accept('Live bus using hazard lights at a mapped stop',bus):reject('No stopped bus with hazard lights');
    }
    case 'living_exit':{
      const a=roadAt(m,h.dist-3),b=roadAt(m,h.dist+3);
      return mapped(a)&&mapped(b)&&a.living&&!b.living?accept('Mapped play-street exit',h):reject('Play-street exit is not mapped');
    }
    case 'roundabout':{
      const s=roadAt(m,h.dist+2);
      return !h.inferred&&(h.mini||mapped(s)&&s.rb)?accept('Mapped roundabout entry',h):reject('No mapped roundabout entry');
    }
    case 'rail':
      return !h.inferred&&finite(h.closedUntil)&&h.closedUntil>world.t ? accept('Actual flashing red railway crossing',h) : reject('Railway crossing is not showing red');
    default:return reject('Question has no supported scene check');
  }
}
