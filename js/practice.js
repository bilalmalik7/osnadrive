// Route-assisted driving and transparent, simulation-only scoring.
import { clamp, hav, bearing, angDiff } from './geo.js';
import { laneCenter, cycleLaneLayout, routePose } from './road.js';
import { stepLongitudinal } from './vehicle-physics.js';
export const OBSERVATION_ACTIONS=['mirrorLeft','mirrorRight','shoulderLeft','shoulderRight'];
export const inputState = () => ({ throttle:false, brake:false, left:false, right:false, signal:0,
  mirrorLeft:false,mirrorRight:false,shoulderLeft:false,shoulderRight:false });
const eligibleTurn=t=>['left','right'].includes(t.dir)&&!t.slight&&!['continue','new name','notification','merge'].includes(t.type);
const frontOf=v=>v.d+v.len/2;
const verifiedTurn=(m,t)=>eligibleTurn(t)&&m.segAt?.(Math.max(0,t.dist-4))?.matched!==false&&m.segAt?.(t.dist+4)?.matched!==false;
const actorActive=a=>a&&!a.hidden&&a.visible!==false&&Number.isFinite(a.s)&&Number.isFinite(a.L)&&a.s>=0&&a.s<a.L&&(!Number.isFinite(a.passS)||a.s<a.passS);
function actorPoint(world,a){try{const p=world.agentPose(a)?.p;return p?.length===2&&p.every(Number.isFinite)?p:null;}catch{return null;}}

// Snapshot the physical scene BEFORE the simulation advances its actors. IDs
// alone do not prove a pedestrian or cyclist actually occupies this conflict.
export function trainingScene(world){
  const {m,ego:v}=world,front=frontOf(v),conflicts=[],near=[];
  const segAt=d=>m.segAt?.(d);
  const actors=(world.agents||[]).filter(a=>actorActive(a)&&['ped','bike'].includes(a.kind));
  const egoPose=world.pose?.(v);
  for(const a of actors){
    const p=actorPoint(world,a);if(!p)continue;
    if(a.kind==='ped'){
      const h=m.hazards.find(h=>h.id===a.hz&&h.type==='zebra'&&(!h.inferred||h.scenario));
      if(h&&h.stopDist-front>=-8&&h.stopDist-front<45&&hav(p,m.line.at(h.dist).p)<(segAt(h.dist)?.width||6)/2+3){
        conflicts.push({key:'hazard-'+h.id,kind:'pedestrian',stopDist:h.stopDist,id:a.id});
      }
    }else if(a.straightThrough===true){
      const t=m.turns.find(t=>t.id===a.hz&&t.dir==='right'&&verifiedTurn(m,t));
      if(t&&t.dist-front>=-8&&t.dist-front<45&&hav(p,m.line.at(t.dist).p)<22){
        conflicts.push({key:'yield-turn-'+t.id,kind:'cyclist',stopDist:t.dist-4,id:a.id});
      }
    }
    // Approximate vehicle envelope in its heading frame. Only use physically
    // observed approach proximity, never a penalty for legal adjacent lanes.
    if(egoPose?.p&&Number.isFinite(egoPose.h)&&v.v>1.5){
      const delta=hav(egoPose.p,p),r=angDiff(egoPose.h,bearing(egoPose.p,p))*Math.PI/180;
      const forward=delta*Math.cos(r),lateral=delta*Math.sin(r);
      if(forward> -v.len/2&&forward<v.len/2+1.3&&Math.abs(lateral)<(v.wid||1.82)/2+.35){
        near.push({id:a.id,kind:a.kind==='ped'?'pedestrian':'cyclist'});
      }
    }
  }
  let following=null;
  for(const other of world.vehicles||[]){
    if(other===v||other.lane==='onc'||other.d<v.d)continue;
    const gap=other.d-other.len/2-front;
    if(!following||gap<following.gap)following={id:other.id,gap};
  }
  return {conflicts,near,following,speed:v.v};
}
// Curvature inferred from the same rounded route geometry used for vehicle pose.
// This is not a surveyed road radius; near vertices use a broad sample window.
export function routeCurvature(model,d){
  const line=model?.line;if(!line||model.segAt?.(d)?.matched!==true)return 0;
  const lo=Math.max(0,d-5),hi=Math.min(line.total,d+5);if(hi-lo<1)return 0;
  return clamp(angDiff(routePose(line,lo).h,routePose(line,hi).h)*Math.PI/180/(hi-lo),-.35,.35);
}
export function driverStep(v, input, dt, seg, layout=cycleLaneLayout(seg), curvature=0) {
  const braking = input.brake;
  const physics=stepLongitudinal(v.v,input,dt,{grade:seg.grade??0,curvature});
  v.gripLimited=physics.lateralLimited;v.tractionUtilization=physics.tractionUtilization;
  v.a=physics.acceleration;v.v=Math.max(0,physics.speed);
  const direction = Number(input.right) - Number(input.left);
  const targetLane = layout.target??laneCenter(seg);
  const half=(v.wid||1.82)/2+.15;
  const lo=layout.motorLeft+half, hi=layout.motorRight-half;
  const previous=Number.isFinite(v.lat)?v.lat:targetLane;
  const offset=previous-targetLane;
  // Rate-limit automatic recentering at changes to lane count/width instead of
  // resetting to the next segment's nominal lane coordinate in a single frame.
  const delta=direction ? direction*Math.min(1.7,v.v*.18)*dt : clamp(-offset,-1.2*dt,1.2*dt);
  const requested=previous+delta;
  v.lat=lo<=hi?clamp(requested,lo,hi):targetLane;
  v.manualOffset=v.lat-targetLane;
  v.blink = input.signal;
  v.brake = braking || v.v < .05;
  return {edge:!!direction&&(requested<lo-.02||requested>hi+.02),lane:!!direction&&Math.abs(v.manualOffset)>.85};
}
export class PracticeScore {
  constructor(report=()=>{}, {observations=false}={}) {
    this.points=100; this.passed=0; this.violations=[]; this.completed=new Set(); this.stopTimes=new Map(); this.fullStops=new Set();
    this.report=report; this.speedTime=0; this.speedEpisode=false; this.laneTime=0; this.laneEpisode=false;
    this.observationsEnabled=observations; this.observations=new Map(); this.previousObservations=new Set();
    this.yielded=new Set(); this.yieldSeen=new Map(); this.followTime=0;this.followId=null;
  }
  observe(world,action){
    if(!this.observationsEnabled||!OBSERVATION_ACTIONS.includes(action))return false;
    const side=action.endsWith('Left')?'left':'right',kind=action.startsWith('mirror')?'mirror':'shoulder';
    const front=frontOf(world.ego),t=world.m.turns.find(t=>verifiedTurn(world.m,t)&&t.dist-front>0&&t.dist-front<=45);
    const relevant=!!t&&t.dir===side&&t.dist-front<=(kind==='mirror'?45:22);
    if(relevant){
      const record=this.observations.get(t.id)||{};
      if(kind==='mirror')record.mirror={at:world.t,dist:front};
      else if(record.mirror&&world.t-record.mirror.at<=20&&(world.input?.signal??world.ego.blink)===(side==='left'?-1:1)){
        record.shoulder={at:world.t,dist:front,mirrorAt:record.mirror.at};
      }
      this.observations.set(t.id,record);
    }
    world.emit?.('observation',{action,side,kind,relevant});
    return relevant;
  }
  guardConflict(conflict){
    this.penalty(conflict.key,`Emergency assist: yield to the simulated ${conflict.kind}`,12);
    this.completed.add('proximity-'+conflict.id);
  }
  updateScene(world,scene,before,front,dt){
    if(!scene)return;
    const activeKeys=new Set(scene.conflicts.map(c=>c.key));
    for(const c of scene.conflicts){
      this.yieldSeen.set(c.key,c);
      const gap=c.stopDist-front;
      if(gap>=-.15&&gap<=8&&world.ego.v<.25&&!this.completed.has(c.key))this.yielded.add(c.key);
      if(before<=c.stopDist&&front>c.stopDist)this.guardConflict(c);
    }
    for(const [key,c] of this.yieldSeen){
      if(!activeKeys.has(key)&&before<=c.stopDist&&front>c.stopDist&&this.yielded.has(key))this.credit(key,`Yielded to the simulated ${c.kind}`);
      if(front>c.stopDist+12)this.yieldSeen.delete(key);
    }
    for(const a of scene.near){
      const c=scene.conflicts.find(c=>c.id===a.id);
      if(c)this.guardConflict(c);
      else this.penalty('proximity-'+a.id,`Unsafe simulated proximity to ${a.kind}`,12);
    }
    const f=scene.following;
    if(f&&scene.speed>2&&f.gap<Math.max(2,scene.speed)){
      if(this.followId!==f.id)this.followTime=0;
      this.followId=f.id;this.followTime+=dt;
      if(this.followTime>.9)this.penalty('gap-'+f.id,'Unsafe simulated following distance',6);
    }else{this.followTime=0;this.followId=null;}

  }
  penalty(key,message,points) {
    if(this.completed.has(key)) return;
    this.completed.add(key); this.points=Math.max(0,this.points-points);
    this.violations.push({message,points});
    this.report({message,delta:-points,points:this.points,passed:this.passed});
  }
  credit(key,message) {
    if(this.completed.has(key)) return;
    this.completed.add(key); this.passed++;
    this.report({message,delta:0,points:this.points,passed:this.passed});
  }
  monitor(world,prev,dt,steer,scene=null) {
    const v=world.ego, m=world.m, front=v.d+v.len/2, before=prev+v.len/2;
    if(this.observationsEnabled){
      const held=new Set(OBSERVATION_ACTIONS.filter(a=>world.input?.[a]));
      for(const action of held)if(!this.previousObservations.has(action))this.observe(world,action);
      this.previousObservations=held;
    }
    this.updateScene(world,scene,before,front,dt);
    const speeding=m.segAt?.(v.d)?.speedMapped!==false && v.v*3.6>m.limitAt(v.d)+3;
    this.speedTime=speeding?this.speedTime+dt:0;
    if(this.speedTime>1.5 && !this.speedEpisode) {
      this.speedEpisode=true; this.penalty('speed-'+this.violations.length,'Speed limit exceeded',5);
    }
    if(!speeding) this.speedEpisode=false;
    this.laneTime=steer.lane||steer.edge?this.laneTime+dt:0;
    if(this.laneTime>1.2&&!this.laneEpisode){
      this.laneEpisode=true; this.penalty('lane-'+this.violations.length,'Keep within your assisted lane',4);
    }
    if(!steer.lane&&!steer.edge)this.laneEpisode=false;
    for(const h of m.hazards){
      const g=h.stopDist-front;
      if(g>12)break;
      if(h.inferred&&!h.scenario)continue; // unverified road rules provide coaching, never real-rule penalties or credits
      if(h.type==='stop'&&!this.fullStops.has(h.id)){
        const duration=g>=-.05&&g<=3&&v.v<.20?(this.stopTimes.get(h.id)||0)+dt:0;
        this.stopTimes.set(h.id,duration);
        if(duration>=.8)this.fullStops.add(h.id);
      }
      const key='hazard-'+h.id;
      if(!(before<=h.stopDist&&front>h.stopDist))continue;
      if(h.type==='stop'){
        if(this.fullStops.has(h.id)&&!world.busy(h))this.credit(key,'Complete stop at STOP sign');
        else this.penalty(key,'STOP sign: full stop and clear junction required',12);
      }else if(h.type==='signal'||h.type==='pedsignal'){
        const signal=world.sig(h);
        if(signal==='red'||signal==='redyellow')this.penalty(key,'Crossed simulated red signal',20);
        else if(signal==='green'&&!world.busy(h))this.credit(key,'Green signal crossed safely');
        else if(world.busy(h))this.penalty(key,'Junction was occupied',12);
      }else if(['give_way','rvl','living_exit','roundabout','zebra'].includes(h.type)){
        if((h.type!=='zebra'||!scene)?world.busy(h):scene.conflicts.some(c=>c.key===key))this.penalty(key,'Failed to yield to simulated traffic',12);
        else this.credit(key,h.type==='zebra'?'Clear simulated pedestrian crossing':'Clear crossing / junction');
      }else if(h.type==='rail'&&world.t<h.closedUntil)this.penalty(key,'Crossed closed simulated level crossing',20);
    }
    for(const t of m.turns){
      if(!eligibleTurn(t))continue;
      const key='turn-'+t.id;
      if(t.dist-front>4&&t.dist-front<35&&v.blink===(t.dir==='left'?-1:1))this.completed.add(key+'-indicated');
      if(before<=t.dist&&front>t.dist){
        if(this.completed.has(key+'-indicated'))this.credit(key,'Turn indicated in advance');
        else this.penalty(key,'Remember to indicate before turning',4);
        if(this.observationsEnabled&&verifiedTurn(m,t)){
          const r=this.observations.get(t.id),side=t.dir==='left'?-1:1;
          const valid=r?.mirror&&r?.shoulder&&r.shoulder.mirrorAt===r.mirror.at&&world.t-r.mirror.at<=20&&world.t-r.shoulder.at<=8&&v.blink===side;
          if(valid)this.credit(key+'-observations','Simulated mirror and shoulder checks completed');
          else this.penalty(key+'-observations','Before turning: check the relevant mirror, signal and check over your shoulder',6);
        }
      }
    }
  }
}
