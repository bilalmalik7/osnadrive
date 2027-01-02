// Traffic simulation: the learner car (ego), other cars, oncoming traffic,
// cross traffic, pedestrians, cyclists, traffic lights and level crossings.
import { local, move, clamp, Line, angDiff, hav } from './geo.js';
import { laneCenter, routePose, hasRightCycleLane, cycleLaneLayout, routeLaneLayout } from './road.js';
import { PracticeScore, driverStep, inputState, trainingScene, routeCurvature } from './practice.js';

const COLORS = ['#e8e8e8', '#222831', '#b71c1c', '#9e9e9e', '#0d47a1', '#2e7d32', '#f5f5f5', '#4e342e', '#37474f', '#c62828', '#fbc02d', '#546e7a'];
const SHIRTS = ['#e53935', '#1e88e5', '#43a047', '#fdd835', '#8e24aa', '#fb8c00', '#00897b', '#3949ab'];
const pick = a => a[Math.floor(Math.random() * a.length)];
function armSegment(arm,incoming){
  const tags=arm.tags||{},fwd=incoming?!arm.outward:!!arm.outward;
  return {tags,fwd,width:arm.width,lanes:Number(tags.lanes)||0,oneway:['yes','1','-1','true'].includes(tags.oneway)||tags.junction==='roundabout'||tags.highway==='motorway'};
}

export class World {
  constructor(model, opts) {
    this.m = model;
    this.opts = opts;            // { density: 0..3 }
    this.t = 0;
    this.vehicles = [];
    this.agents = [];            // free-moving: cross cars, pedestrians, cyclists
    this.nid = 1;
    this.listeners = [];
    this.done = false;
    this.manual = !!opts.manual;
    this.input = opts.input || inputState();
    this.practice = this.manual ? new PracticeScore(e => this.emit('practice',e),{observations:!!opts.observations}) : null;
    this.holdUntil = this.manual ? 0 : 3.5;
    this.lastLim = null;
    this.lastWait = null;
    this.cool = {};
    this.stats = { waits: 0, stops: 0, overSpeed: 0, time: 0, events: {} };
    for (const h of model.hazards) { h.rolled = h.announced = false; h.closedUntil = 0; h.nextCross = 0; }
    for (const t of model.turns) t.rolled = t.announced = false;
    this.ego = this.mkVeh('ego', Math.min(3,model.total/4), { color: '#1565c0', driver: true });
    this.ego.blink = this.manual ? 0 : -1;
    this.tOnc = 2; this.tFwd = 3; this.tBehind = 8;
    const n = [0, 2, 4, 7][opts.density];
    for (let k = 0; k < n; k++) {
      const d = 90 + Math.random() * Math.min(900, model.total - 150);
      if (d < model.total - 60 && this.free(d, 30)) this.spawnFwd(d);
    }
  }

  observe(action){return this.practice?.observe(this,action)??false;}
  on(fn) { this.listeners.push(fn); }
  emit(type, data) { for (const fn of this.listeners) fn(type, data); }

  mkVeh(lane, d, o = {}) {
    const v = {
      id: this.nid++, lane, d, v: o.v ?? 0, a: 0, len: o.len || 4.3 + Math.random() * 0.5, wid: o.wid || 1.82,
      color: o.color || pick(COLORS), driver: o.driver ?? true, shirt: pick(SHIRTS),
      aggr: o.aggr || 0.92 + Math.random() * 0.12, cleared: new Set(), wait: 0, blink: 0,
      lat: routeLaneLayout(this.m,d,lane==='onc').target, despawnAt: o.despawnAt ?? Infinity,
      kind: o.kind || 'car', busStopId: o.busStopId, busDwellUntil: o.busDwellUntil,
      hazards: false, leaving: false, departAnnounced: false, brake: false,
    };
    this.vehicles.push(v);
    return v;
  }
  free(d, r) { return !this.vehicles.some(v => v.lane !== 'onc' && Math.abs(v.d - d) < r); }
  nextTurnAfter(d) { const t = this.m.turns.find(t => t.dist > d + 5 && t.dir !== 'arrive'); return t ? t.dist - 3 : this.m.total - 5; }
  spawnFwd(d, v) { return this.mkVeh('fwd', d, { v: v ?? this.m.profileAt(d) * 0.8, despawnAt: this.nextTurnAfter(d) }); }
  spawnBusAtStop(h) {
    const d=h.dist;
    if(d-this.ego.d<25||d>this.m.total-20||this.vehicles.some(v=>v.lane!=='onc'&&Math.abs(v.d-d)<12))return false;
    const bus=this.mkVeh('fwd',d,{kind:'bus',v:0,len:10.5,wid:2.5,aggr:.72,despawnAt:Math.min(this.nextTurnAfter(d),this.m.total-12)});
    bus.busStopId=h.id;
    bus.busDwellUntil=this.t+10;
    bus.hazards=true;
    return true;
  }

  sig(h) {
    const s = h.sig, C = s.G + s.Y + s.R + s.RY, tt = (this.t + s.off) % C;
    if (tt < s.G) return 'green';
    if (tt < s.G + s.Y) return 'yellow';
    if (tt < s.G + s.Y + s.R) return 'red';
    return 'redyellow';
  }
  // Side-street cars waiting for their own right of way do not occupy the
  // crossing once the learner's light is green. Cars already inside always win.
  busy(h) {
    return this.agents.some(a => {
      if(a.s>=a.passS)return false;
      if(a.hz!==h.id&&!(a.crossAt!==undefined&&h.j&&Math.abs(a.crossAt-h.j.dist)<8))return false;
      return !(a.crossSignal&&(!h.sig||this.sig(h)!=='red')&&a.s<=a.entryS+.01);
    });
  }
  redRemaining(h) {
    if(this.sig(h)!=='red')return 0;
    const s=h.sig, cycle=s.G+s.Y+s.R+s.RY;
    return s.G+s.Y+s.R-(this.t+s.off)%cycle;
  }
  crossingOccupied(a,h) {
    const at=a.crossAt,clear=a.crossClear;
    return this.vehicles.some(v=> {
      if(v.lane==='onc')return v.d-v.len/2<at+clear&&v.d+v.len/2>at-clear;
      // A stopped car behind its own line is not inside the crossroads;
      // don't hold cross traffic forever at a signal tagged on the junction.
      return v.d+v.len/2>h.stopDist+.45&&v.d-v.len/2<at+clear;
    });
  }

  // --------------- controllers ---------------
  ctrlFwd(v, leader) {
    const m = this.m, d = v.d + v.len / 2, isEgo = v === this.ego; // front bumper
    let tv = m.profileAt(d) * (isEgo ? 1 : v.aggr);
    let stopAt = Infinity, reason = null, rh = null;
    const consider = (at, r, h) => { if (at < stopAt && at > d - 0.6) { stopAt = at; reason = r; rh = h; } };
    const cap = (at, vc) => { const g = at - d; if (g > 0) tv = Math.min(tv, Math.sqrt(vc * vc + 2 * 1.4 * Math.max(0, g))); };

    if(v.busStopId!==undefined){
      if(this.t<v.busDwellUntil){
        v.leaving=this.t>=v.busDwellUntil-2;
        v.hazards=!v.leaving;
        v.blink=v.leaving?-1:0;
        consider(d,'bus-stop',v);tv=0;
      }else{
        v.hazards=false;
        const follower=this.vehicles
          .filter(other=>other!==v&&other.lane!=='onc'&&other.d<v.d)
          .sort((a,b)=>b.d-a.d)[0];
        const gap=follower?v.d-v.len/2-(follower.d+follower.len/2):Infinity;
        const blocked=v.v<.2&&follower&&follower.v>1.5&&gap<Math.max(12,follower.v*1.5);
        v.leaving=true;
        v.blink=-1;
        if(blocked){
          consider(d,'bus-stop',v);
          tv=0;
        }else{
          v.busDepartureAt??=this.t;
          v.leaving=this.t<v.busDepartureAt+2.5;
          v.blink=v.leaving?-1:0;
          tv=Math.min(tv,8.5);
        }
      }
    }

    for (const h of m.hazards) {
      if (h.stopDist < d - 4) continue;
      if (h.stopDist > d + 170) break;
      const g = h.stopDist - d;
      switch (h.type) {
        case 'signal': case 'pedsignal': {
          const st = this.sig(h);
          h.state = st;
          if (st === 'green') { if (this.busy(h)) consider(h.stopDist, 'clear', h); break; }
          if (st === 'yellow' && v.v > 2 && g < v.v * v.v / (2 * 3.5) + 0.5) break; // too close to stop safely: go
          if (g > -0.5) consider(h.stopDist, 'red', h);
          break;
        }
        case 'stop':
          if (!v.cleared.has(h.id)) {
            // Once the full stop is acknowledged, do not retain a zero-speed
            // cap for a front bumper infinitesimally behind the stop line.
            // That cap can permanently trap assisted drive at the line.
            cap(h.stopDist, 0);
            consider(h.stopDist, 'stop', h);
            if (g < 1.3 && v.v < 0.2) { v.wait += this.dt; if (v.wait > 2.2) { v.cleared.add(h.id); v.wait = 0; } }
          } else if (this.busy(h)) consider(h.stopDist, 'yield', h);
          break;
        case 'give_way': case 'living_exit':
          cap(h.stopDist, 2.8);
          if (this.busy(h)) consider(h.stopDist, 'yield', h);
          break;
        case 'rvl':
          cap(h.stopDist, 3.8);
          if (this.busy(h)) consider(h.stopDist, 'rvl', h);
          break;
        case 'roundabout':
          cap(h.stopDist, 3.5);
          if (this.busy(h)) consider(h.stopDist, 'yield', h);
          break;
        case 'zebra':
          cap(h.stopDist, 4.2);
          if (this.busy(h)) consider(h.stopDist, 'ped', h);
          break;
        case 'crossing': cap(h.stopDist, 6.5); break;
        case 'rail':
          cap(h.stopDist, 4.5);
          if (this.t < h.closedUntil) consider(h.stopDist, 'rail', h);
          break;
        case 'bus': cap(h.stopDist, 8.5); break;
        default: break;
      }
    }
    if (isEgo) {
      for (const t of m.turns) {
        const g = t.dist - d;
        if (g < -4 || g > 120) continue;
        if (t.dir === 'left' || t.dir === 'uturn') { if (this.oncomingConflict(t)) consider(t.dist - 3, 'left', t); }
        else if (t.dir === 'right' && this.agents.some(a => a.hz === t.id && a.s < a.passS)) consider(t.dist - 4, 'right', t);
      }
      if (this.t < this.holdUntil) consider(d, 'start', null);
      consider(m.total, 'arrive', null);
    }
    // Follow a cyclist sharing the motor lane before its mapped straight-through
    // path leaves this route; no imaginary overtaking through the actor.
    for(const a of this.agents){
      if(!a.sharesMotorLane||a.s>=a.turnS)continue;
      const at=a.routeStart+a.s,g=at-d;
      if(g>0&&g<80){tv=Math.min(tv,Math.max(0,(g-2.6)/1.5)+a.v*.35);consider(at-2.6+a.v*a.v/7,'bike',a);}
    }
    if (leader) {
      const gap = leader.d - leader.len / 2 - d, s0 = 2.6, T = 1.5;
      if (gap < 80) {
        tv = Math.min(tv, Math.max(0, (gap - s0) / T) + leader.v * 0.35);
        consider(d + gap - s0 + leader.v * leader.v / 7, 'follow', leader);
      }
    }
    const g = stopAt - d;
    if (stopAt < Infinity) tv = Math.min(tv, g <= 0.35 ? 0 : Math.sqrt(2 * 1.7 * (g - 0.35)));
    return { tv, stopAt: stopAt - v.len / 2, reason, rh };
  }

  ctrlOnc(v, leader) {
    const m = this.m, d = v.d - v.len / 2; // front bumper (driving towards smaller d)
    let tv = m.profileAt(d) * v.aggr, stopAt = -Infinity;
    for (const h of m.hazards) {
      const inside=this.agents.find(a=>a.hz===h.id&&a.crossAt!==undefined&&a.s>a.entryS&&a.s<a.passS);
      if(h.type==='zebra'&&this.busy(h)||inside){
        const at=inside?inside.crossAt+inside.crossClear+1:h.dist+4;
        if(at<=d+.5&&at>=d-170)stopAt=Math.max(stopAt,at);
      }
      if (h.type !== 'signal'&&h.type!=='pedsignal') continue;
      const sp = (h.j ? h.j.dist : h.stopDist + 9) + Math.max(9,(m.segAt(h.dist).width||6)/2+4.5);
      if (sp > d + 0.5 || sp < d - 170) continue;
      const st = this.sig(h), g = d - sp;
      if (st === 'green' || (st === 'yellow' && v.v > 2 && g < v.v * v.v / 7 + 0.5)) continue;
      if (sp > stopAt) stopAt = sp;
    }
    if (leader) {
      const gap = d - (leader.d + leader.len / 2);
      if (gap < 80) { tv = Math.min(tv, Math.max(0, (gap - 2.6) / 1.5) + leader.v * 0.35); stopAt = Math.max(stopAt, d - gap + 2.6 - leader.v * leader.v / 7); }
    }
    if (stopAt > -Infinity) { const g = d - stopAt; tv = Math.min(tv, g <= 0.35 ? 0 : Math.sqrt(2 * 1.7 * (g - 0.35))); }
    return { tv, stopAt: stopAt + v.len / 2, reason: null };
  }

  oncomingConflict(t) {
    return this.vehicles.some(o => o.lane === 'onc' && o.d > t.dist - 4 && ((o.d < t.dist + 14 && o.v > 0.3) || (o.d < t.dist + 65 && o.v > 1.5)));
  }

  // --------------- spawning ---------------
  spawnCross(h, armBrg, opts = {}) {
    // Use mapped incoming AND legal outgoing side arms; never silently merge
    // onto the learner route, invent an exit, or run against a one-way tag.
    const arms=h.j?.side || [];
    const arm=arms.filter(a=>a.inflow&&a.carAllowed!==false&&a.path?.length>1).sort((a,b)=>Math.abs(angDiff(armBrg,a.brg))-Math.abs(angDiff(armBrg,b.brg)))[0];
    if(!arm||Math.abs(angDiff(armBrg,arm.brg))>30)return false;
    const j=h.j,m=this.m;
    const out=arms.filter(a=>a!==arm&&a.carAllowed!==false&&a.outflow===true&&a.path?.length>1&&Math.abs(angDiff(arm.brg+180,a.brg))<=45)
      .sort((a,b)=>Math.abs(angDiff(arm.brg+180,a.brg))-Math.abs(angDiff(arm.brg+180,b.brg)))[0];
    if(!out)return false; // no verified straight-through motor-vehicle exit
    // One active cross-road vehicle per small junction region. This is a
    // conservative reservation, not a lane-network/turn-conflict solver.
    if(this.agents.some(a=>a.kind==='car'&&a.crossAt!==undefined&&Math.abs(a.crossAt-j.dist)<30&&a.s<a.L))return false;
    const incoming=new Line(arm.path), outgoing=new Line(out.path);
    const sp=Math.min(opts.v||7.5+Math.random()*2.5,arm.speedMps||Infinity,out.speedMps||Infinity);
    const clear=Math.max(6,(m.segAt(j.dist).width||6)/2+3.5);
    const d0=Math.min(incoming.total,opts.eta?clamp(sp*opts.eta,clear+4,65):45);
    if(d0<clear+2||outgoing.total<clear+3)return false;
    const inPoints=incoming.slice(0,d0).reverse(), after=outgoing.slice(0,40);
    const path=new Line([...inPoints,...after.slice(1)]);
    const entryS=Math.max(0,d0-clear), passS=Math.min(path.total,d0+clear);
    const crossSignal=h.type==='signal'&&!!h.sig;
    // Do not launch a new car if it cannot clear within the simulated red phase.
    if(crossSignal&&this.redRemaining(h)<passS/sp+1)return false;
    const a={id:this.nid++,kind:'car',hz:h.id,armBrg:arm.brg,path,s:0,L:path.total,v:sp,
      crossAt:j.dist,crossClear:clear,crossSignal,entryS,passS,junctionS:d0,
      lateralIn:laneCenter(armSegment(arm,true)),lateralOut:laneCenter(armSegment(out,false)),delay:0,len:4.4,wid:1.82,
      color:pick(COLORS),shirt:pick(SHIRTS),driver:true};
    // Reject overlapping spawn locations across even different junctions.
    if(this.agents.some(b=>b.kind==='car'&&hav(this.agentPose(a).p,this.agentPose(b).p)<8))return false;
    this.agents.push(a);
    return true;
  }
  spawnPed(h, eta = 6) {
    if(h.type!=='zebra'||!h.mappedTags)return false;
    const side = Math.random() < 0.5 ? 1 : -1;
    const at=this.m.line.at(h.dist), width=(this.m.segAt(h.dist).width||6)+2;
    const start = local(at.p, at.brg, 0, side * width/2);
    const child=h.schoolSafety?.mapped===true||(this.m.exam===true&&h.examChild===true);
    this.agents.push({ id: this.nid++, kind: 'ped', child, schoolSiteId:child?(h.schoolSafety?.siteId??'mock-exam'):undefined,
      hz: h.id, p0: start, brg: (at.brg - side * 90 + 360) % 360, s: 0, L: width,
      v: child ? 0.9 + Math.random() * 0.2 : 1.2 + Math.random() * 0.4,
      passS: width-.5, delay: Math.max(child?1.5:0.5, eta - 5), color: pick(SHIRTS) });
    return true;
  }
  spawnBike(t) {
    // At a right turn, a meaningful cyclist must follow the straight mapped
    // arm, not turn along the learner's route. No mapped arm = no scenario.
    const m=this.m,j=m.junctions.find(j=>Math.abs(j.dist-t.dist)<18);
    if(!j)return false;
    const incoming=m.segAt(Math.max(0,j.dist-8));
    if(incoming.tags.bicycle==='no'||incoming.hw?.startsWith('motorway'))return false;
    const arm=j.side.filter(a=>a.bikeAllowed!==false&&a.bikeOutflow!==false&&a.path?.length>1&&Math.abs(angDiff(j.inBrg,a.brg))<30)
      .sort((a,b)=>Math.abs(angDiff(j.inBrg,a.brg))-Math.abs(angDiff(j.inBrg,b.brg)))[0];
    if(!arm)return false;
    const start=Math.max(0,j.dist-23),before=m.line.slice(start,j.dist);
    const after=new Line(arm.path);
    if(after.total<8)return false;
    const path=new Line([...before,...after.slice(0,Math.min(34,after.total)).slice(1)]);
    const cycleLane=hasRightCycleLane(incoming)?cycleLaneLayout(incoming).right:null;
    if(!cycleLane&&this.vehicles.some(v=>v.lane!=='onc'&&Math.abs(v.d-start)<(v.len/2+3)))return false;
    this.agents.push({id:this.nid++,kind:'bike',hz:t.id,path,routeStart:start,s:0,L:path.total,v:5,
      passS:Math.min(path.total,j.dist-start+6),turnS:j.dist-start,delay:0,straightThrough:true,
      sharesMotorLane:!cycleLane,lateral:cycleLane?.center??laneCenter(incoming),color:'#e4ae20'});
    return true;
  }
  spawnSignalBike(h){
    const m=this.m,seg=m.segAt(h.stopDist);
    if(!hasRightCycleLane(seg))return false;
    const start=Math.max(0,h.stopDist-34),end=Math.min(m.total,h.dist+26);
    if(end-start<15)return false;
    const path=new Line(m.line.slice(start,end));
    const stopS=Math.max(0,h.stopDist-start-1);
    this.agents.push({id:this.nid++,kind:'bike',hz:h.id,path,routeStart:start,s:0,L:path.total,v:4.7,
      passS:Math.min(path.total,stopS+8),delay:0,signalId:h.id,stopS,
      lateral:cycleLaneLayout(seg).right.center,color:'#e4ae20'});
    return true;
  }

  spawnLogic(dt) {
    const e = this.ego, m = this.m, dens = this.opts.density, quiz=!!this.opts.quiz;
    if(dens===0)return;
    for (const h of m.hazards) {
      const g = h.stopDist - e.d;
      if (g > 85) break;
      if (h.rolled || g < 0 || g > (quiz?40:80)) continue;
      h.rolled = true;
      const arms = h.j ? h.j.side.filter(a => a.inflow).map(a => a.brg) : [];
      const r = Math.random();
      const eta = g / Math.max(e.v * 0.75, 4) + (h.type === 'stop' ? 2.5 : 0.5);
      const examChild=h.examChild===true&&m.exam===true;
      if (h.type === 'rvl' && h.j?.rightArm && (quiz||r < 0.6)) this.spawnCross(h, h.j.rightArm.brg, { eta });
      else if ((h.type === 'stop' || h.type === 'give_way' || h.type === 'living_exit') && arms.length && (quiz||r < 0.55)) this.spawnCross(h, pick(arms), { eta });
      else if (h.type === 'roundabout' && r < 0.5) this.spawnCross(h, h.inBrg - 80, { v: 6, eta });
      else if (h.type === 'zebra' && (examChild||quiz||r < 0.65)) this.spawnPed(h,quiz||examChild?12:eta);
      else if (h.type === 'bus' && (quiz||r < 0.7)) this.spawnBusAtStop(h);
      else if(h.type==='signal' && (quiz||r<.6))this.spawnSignalBike(h);
      else if (h.type === 'rail' && r < 0.4) h.closedUntil = this.t + 10 + Math.random() * 8;
    }
    for (const t of m.turns) {
      const g = t.dist - e.d;
      if (t.rolled || g < 0 || g > 95) continue;
      if (t.dir === 'left' && g < (quiz?45:95)) {
        t.rolled = true;
        const ahead=t.dist+(quiz?23:75);
        if (dens > 0 && !m.oneway(ahead) && m.segAt(ahead).lanes!==1 && (quiz||Math.random() < 0.6) && ahead < m.total && !this.vehicles.some(v=>v.lane==='onc'&&Math.abs(v.d-ahead)<15))
          this.mkVeh('onc', ahead, { v: quiz?5:8 });
      } else if (t.dir === 'right' && g < (quiz?35:60)) {
        t.rolled = true;
        if (quiz||Math.random() < 0.5) this.spawnBike(t);
      }
    }
    if (dens === 0) return;
    // cross traffic at red lights
    for (const h of m.hazards) {
      const g = h.stopDist - e.d;
      if (g > 130) break;
      if (h.type !== 'signal' || g < -5) continue;
      if (this.sig(h) === 'red' && this.t > h.nextCross) {
        const arms = h.j ? h.j.side.map(a => a.brg) : [h.inBrg + 90, h.inBrg - 90];
        if (arms.length) this.spawnCross(h, pick(arms), { v: 9 + Math.random() * 3 });
        h.nextCross = this.t + (4.5 - dens) + Math.random() * 3;
      }
    }
    this.tOnc -= dt; this.tFwd -= dt; this.tBehind -= dt;
    if (this.tOnc <= 0) {
      this.tOnc = (10 - dens * 2.3) * (0.6 + Math.random() * 0.8);
      const d = e.d + 230 + Math.random() * 150;
      if (d < m.total - 10 && !m.oneway(d) && m.segAt(d).lanes!==1 && !this.vehicles.some(o => o.lane === 'onc' && Math.abs(o.d - d) < 30))
        this.mkVeh('onc', d, { v: m.profileAt(d) * 0.9 });
    }
    if (this.tFwd <= 0) {
      this.tFwd = 6 + Math.random() * 6;
      const ahead = this.vehicles.filter(o => o.lane === 'fwd' && o.d > e.d).length;
      const d = e.d + 220 + Math.random() * 120;
      if (ahead < dens + 1 && d < m.total - 60 && this.free(d, 35)) this.spawnFwd(d);
    }
    if (this.tBehind <= 0 && dens >= 2) {
      this.tBehind = 14 + Math.random() * 10;
      const d = e.d - 70;
      if (d > 20 && !this.vehicles.some(o => o.lane === 'fwd' && o.d < e.d && o.d > e.d - 140)) {
        const v = this.mkVeh('fwd', d, { v: e.v });
        v.despawnAt = this.nextTurnAfter(e.d);
      }
    }
  }

  // --------------- main step ---------------
  step(dt) {
    if (this.done) return;
    this.t += dt;
    this.dt = dt;
    this.stats.time += dt;
    const e = this.ego, m = this.m;
    this.spawnLogic(dt);

    const fwd = this.vehicles.filter(v => v.lane !== 'onc').sort((a, b) => a.d - b.d);
    const onc = this.vehicles.filter(v => v.lane === 'onc').sort((a, b) => b.d - a.d);
    const ctl = new Map();
    fwd.forEach((v, i) => ctl.set(v, this.ctrlFwd(v, fwd[i + 1])));
    onc.forEach((v, i) => ctl.set(v, this.ctrlOnc(v, onc[i + 1])));

    const scene=this.manual&&this.opts.observations?trainingScene(this):null;
    let manualPrev = e.d, steering = {lane:false,edge:false};
    // Leaders advance first; trailing cars can then respect the leaders' new
    // bumper positions. The controller's smooth braking remains the primary
    // following behavior, with a final geometric minimum-gap guard.
    const leaders=new Map();
    for(const lane of [fwd,onc])lane.forEach((v,i)=>leaders.set(v,lane[i+1]));
    for (const v of [...fwd].reverse().concat([...onc].reverse())) {
      const c = ctl.get(v), prev = v.d;
      const bikeStop=v.lane==='onc'?Infinity:this.agents.reduce((d,a)=>{
        const at=a.routeStart+a.s;
        return a.sharesMotorLane&&a.s<a.turnS&&at>=v.d ? Math.min(d,at-v.len/2-2) : d;
      },Infinity);
      if(v===e && this.manual){
        if(this.input.cruise&&!this.input.brake){
          const priorSpeed=v.v;
          // Even a small positive target must be reachable near a stop or
          // destination: a deadband of 0.4 m/s could stall creep forever.
          steering=driverStep(v,{...this.input,throttle:c.tv>v.v,brake:false},dt,m.segAt(v.d),routeLaneLayout(m,v.d),routeCurvature(m,v.d));
          v.v=Math.min(v.v,Math.max(0,c.tv));
          if(c.stopAt<Infinity&&v.d+v.v*dt>c.stopAt&&v.d<=c.stopAt){v.d=c.stopAt;v.v=0;}
          v.a=(v.v-priorSpeed)/dt;
          v.brake=v.a<-.6||v.v<.05;
        }else steering=driverStep(v,this.input,dt,m.segAt(v.d),routeLaneLayout(m,v.d),routeCurvature(m,v.d));
        const leader=leaders.get(v);
        const maxD=Math.min(leader?leader.d-leader.len/2-v.len/2-1.6:Infinity,bikeStop);
        let next=v.d+v.v*dt;
        if(next>maxD){
          if(v.v>1.5)this.practice.penalty('gap-'+(leader?.id??'bike'),'Emergency assist: unsafe following distance',10);
          next=Math.max(v.d,maxD);v.v=0;v.brake=true;v.a=-6.5;
        }
        const end=m.total-v.len/2;
        if(next>=end){
          if(v.v>2)this.practice.penalty('arrival','Brake before reaching the destination',5);
          next=Math.max(v.d,end);v.v=0;v.brake=true;
        }
        v.d=next;
        v.reason=c.reason==='arrive'&&m.total-v.d>15?null:c.reason;v.why=c.rh;
        continue;
      }
      const a = clamp(2.2 * (c.tv - v.v), -6.5, v.v < 3 ? 2.3 : 1.6);
      v.a = a;
      v.v = Math.max(0, v.v + a * dt);
      if (v.lane === 'onc') {
        v.d -= v.v * dt;
        if (c.stopAt > -Infinity && v.d < c.stopAt && prev >= c.stopAt) { v.d = c.stopAt; v.v = 0; }
      } else {
        v.d += v.v * dt;
        if (c.stopAt < Infinity && c.tv === 0 && v.d > c.stopAt && prev <= c.stopAt + 0.01) { v.d = Math.max(prev, c.stopAt); v.v = 0; }
      }
      const leader=leaders.get(v);
      let guarded=false;
      if(leader){
        const sep=(leader.len+v.len)/2+1.6;
        if(v.lane==='onc'&&v.d<leader.d+sep){v.d=Math.min(prev,leader.d+sep);guarded=true;}
        else if(v.lane!=='onc'&&v.d>leader.d-sep){v.d=Math.max(prev,leader.d-sep);guarded=true;}
      }
      if(v.lane!=='onc'&&v.d>bikeStop){v.d=Math.max(prev,bikeStop);guarded=true;}
      if(guarded){v.v=0;v.a=-6.5;}
      v.brake = guarded || a < -0.6 || (v.v < 0.05 && c.tv < 0.1);
      v.reason = c.reason; v.why = c.rh;
      const layout=routeLaneLayout(m,v.d,v.lane==='onc'), half=v.wid/2+.1;
      const lo=layout.motorLeft+half,hi=layout.motorRight-half;
      const lat=lo<=hi?clamp(layout.target,lo,hi):(lo+hi)/2;
      v.lat+=clamp(lat-v.lat,-1.2*dt,1.2*dt);
      // Anticipate narrowing, but if source road is narrower than the car or
      // speed leaves insufficient room, retain markup bounds as best effort.
      const actual=cycleLaneLayout(m.segAt(v.d));
      const actualLo=actual.motorLeft+half, actualHi=actual.motorRight-half;
      v.lat=actualLo<=actualHi?clamp(v.lat,actualLo,actualHi):(actualLo+actualHi)/2;
    }
    for (const a of this.agents) {
      const before=a.s;
      if(a.delay>0){a.delay-=dt;a.motionV=0;continue;}
      const signal=a.signalId&&m.hazards.find(h=>h.id===a.signalId);
      const activeCross=signal&&this.agents.some(b=>b.hz===signal.id&&b.crossAt!==undefined&&b.s>b.entryS&&b.s<b.passS);
      if(signal&&a.s<=a.stopS&&(this.sig(signal)!=='green'||activeCross))a.s=Math.min(a.stopS,a.s+a.v*dt);
      else if(a.crossAt!==undefined&&a.s<=a.entryS){
        const h=m.hazards.find(h=>h.id===a.hz);
        const redBlocked=a.crossSignal&&(!h||this.redRemaining(h)<(a.passS-a.entryS)/a.v+1);
        if(!h||redBlocked||this.crossingOccupied(a,h))a.s=Math.min(a.entryS,a.s+a.v*dt);
        else a.s+=a.v*dt;
      }else a.s+=a.v*dt;
      a.motionV=dt>0?(a.s-before)/dt:0;
    }
    this.agents = this.agents.filter(a => a.s < a.L);
    this.vehicles = this.vehicles.filter(v => v === e || (v.lane === 'fwd'
      ? v.d < v.despawnAt && v.d < m.total - 3 && v.d > e.d - 220
      : v.d > 2 && v.d > e.d - 90 && !m.oneway(v.d)&&m.segAt(v.d).lanes!==1));

    if(this.manual)this.practice.monitor(this,manualPrev,dt,steering,scene);
    this.egoLogic();
  }

  egoLogic() {
    const e = this.ego, m = this.m, t = this.t;
    // indicator
    let blink = 0;
    if (t < this.holdUntil + 2) blink = -1;
    for (const tr of m.turns) {
      const g = tr.dist - e.d;
      if (tr.dir === 'arrive') { if (g < 40) blink = 1; continue; }
      if (g < 55 && g > -8) { if (tr.dir === 'left' || tr.dir === 'uturn') blink = -1; else if (tr.dir === 'right') blink = 1; }
    }
    for (const x of m.rbExits) { const g = x - e.d; if (g < 28 && g > -5) blink = 1; }
    if (!this.manual) e.blink = blink;

    // announcements
    for (const h of m.hazards) {
      const g = h.stopDist - e.d;
      if (g > 90) break;
      if (!h.announced && g > 0 && g < (h.type === 'bus' || h.type === 'crossing' ? 45 : 80)) {
        h.announced = true;
        const schoolChild=this.agents.some(a=>a.kind==='ped'&&a.child&&a.hz===h.id&&a.s<a.L);
        this.emit('approach', { h, state: h.sig ? this.sig(h) : null, busy: this.busy(h),
          bus: this.vehicles.find(v=>v.kind==='bus'&&v.busStopId===h.id),schoolChild });
      }
    }
    for(const bus of this.vehicles){
      if(bus.kind==='bus'&&bus.leaving&&!bus.departAnnounced&&bus.d>e.d&&bus.d-e.d<50){
        bus.departAnnounced=true;
        this.emit('bus_depart',{busStopId:bus.busStopId});
      }
    }
    for (const tr of m.turns) {
      const g = tr.dist - e.d;
      if (!tr.announced && g > 0 && g < (tr.dir === 'arrive' ? 60 : 75)) { tr.announced = true; this.emit('turn', tr); }
    }
    for (const x of m.rbExits) { const k = 'rbx' + x; if (!this.cool[k] && x - e.d < 30 && x - e.d > 0) { this.cool[k] = 1; this.emit('rbexit', {}); } }

    const lim = m.limitAt(e.d);
    if (lim !== this.lastLim) { if (this.lastLim !== null) this.emit('limit', { lim, prev: this.lastLim, living: m.segAt(e.d).living }); this.lastLim = lim; }
    if (e.v * 3.6 > lim + 3) this.stats.overSpeed += this.dt;

    // waiting / going
    const waiting = e.v < 0.25 && e.reason && e.reason !== 'start' && e.reason !== 'arrive' && e.reason !== 'follow';
    const key = waiting ? e.reason + ':' + (e.why && e.why.id) : null;
    if (key && key !== this.lastWait) {
      this.lastWait = key; this.lastReason = e.reason; this.lastRh = e.why;
      this.stats.waits++;
      this.emit('wait', { reason: e.reason, h: e.why, state: e.why && e.why.sig ? this.sig(e.why) : null });
    } else if (!key && this.lastWait && e.v > 1) {
      this.emit('go', { reason: this.lastReason, h: this.lastRh });
      this.lastWait = null;
    }
    if (this.lastReason === 'red' && this.lastWait && this.lastRh && this.sig(this.lastRh) === 'redyellow' && !this.cool['ry' + this.lastRh.id]) {
      this.cool['ry' + this.lastRh.id] = 1;
      this.emit('redyellow', {});
    }
    if (e.reason === 'follow' && e.v > 3 && e.why && e.why.brake && (this.cool.follow || 0) < t) {
      this.cool.follow = t + 35;
      this.emit('follow', {});
    }
    if (t >= this.holdUntil && (!this.manual || e.v>.5) && !this.cool.start) { this.cool.start = 1; this.emit('depart', {}); }
    if (e.d >= m.total - e.len / 2 - 0.8 && e.v < 0.2) { this.done = true; this.emit('arrive', { stats: { ...this.stats, practice: this.practice ? { points: this.practice.points, passed: this.practice.passed, violations: this.practice.violations } : null } }); }
  }

  // position/heading of anything for rendering
  pose(v) {
    return routePose(this.m.line,v.d,v.lat,v.lane === 'onc');
  }
  agentPose(a) {
    if(a.path){
      let lateral=a.lateral??1.35;
      if(a.crossAt!==undefined){
        const f=clamp((a.s-a.junctionS+4)/8,0,1);
        lateral=a.lateralIn*(1-f)+a.lateralOut*f;
      }
      return routePose(a.path,a.s,lateral);
    }
    if(a.routeStart!==undefined){const d=a.routeStart+a.s;return routePose(this.m.line,d,Math.max(0,(this.m.segAt(d).width||6)/2-.5));}
    return { p: move(a.p0, a.brg, a.s), h: a.brg };
  }
}
