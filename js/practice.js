// Route-assisted driving and transparent, simulation-only scoring.
import { clamp } from './geo.js';
import { laneCenter, cycleLaneLayout } from './road.js';
import { stepLongitudinal } from './vehicle-physics.js';
export const inputState = () => ({ throttle:false, brake:false, left:false, right:false, signal:0 });
export function driverStep(v, input, dt, seg, layout=cycleLaneLayout(seg)) {
  const braking = input.brake;
  const physics=stepLongitudinal(v.v,input,dt,{grade:seg.grade??0});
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
  constructor(report=()=>{}) {
    this.points=100; this.passed=0; this.violations=[]; this.completed=new Set(); this.stopTimes=new Map();
    this.report=report; this.speedTime=0; this.speedEpisode=false; this.laneTime=0; this.laneEpisode=false;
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
  monitor(world,prev,dt,steer) {
    const v=world.ego, m=world.m, front=v.d+v.len/2, before=prev+v.len/2;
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
      if(g>=-.25&&g<=3&&v.v<.20) this.stopTimes.set(h.id,(this.stopTimes.get(h.id)||0)+dt);
      const key='hazard-'+h.id;
      if(!(before<=h.stopDist&&front>h.stopDist))continue;
      if(h.type==='stop'){
        if((this.stopTimes.get(h.id)||0)>=.8&&!world.busy(h))this.credit(key,'Complete stop at STOP sign');
        else this.penalty(key,'STOP sign: full stop and clear junction required',12);
      }else if(h.type==='signal'||h.type==='pedsignal'){
        const signal=world.sig(h);
        if(signal==='red'||signal==='redyellow')this.penalty(key,'Crossed simulated red signal',20);
        else if(signal==='green'&&!world.busy(h))this.credit(key,'Green signal crossed safely');
        else if(world.busy(h))this.penalty(key,'Junction was occupied',12);
      }else if(['give_way','rvl','living_exit','roundabout','zebra'].includes(h.type)){
        if(world.busy(h))this.penalty(key,'Failed to yield to simulated traffic',12);
        else this.credit(key,'Clear crossing / junction');
      }else if(h.type==='rail'&&world.t<h.closedUntil)this.penalty(key,'Crossed closed simulated level crossing',20);
    }
    for(const t of m.turns){
      if(!['left','right'].includes(t.dir)||t.slight)continue;
      const key='turn-'+t.id;
      if(t.dist-front>4&&t.dist-front<35&&v.blink===(t.dir==='left'?-1:1))this.completed.add(key+'-indicated');
      if(before<=t.dist&&front>t.dist){
        if(this.completed.has(key+'-indicated'))this.credit(key,'Turn indicated in advance');
        else this.penalty(key,'Remember to indicate before turning',4);
      }
    }
  }
}
