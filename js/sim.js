// Traffic simulation: the learner car (ego), other cars, oncoming traffic,
// cross traffic, pedestrians, cyclists, traffic lights and level crossings.
import { local, move, clamp, Line, angDiff } from './geo.js';
import { laneCenter, routePose } from './road.js';
import { PracticeScore, driverStep, inputState } from './practice.js';

const COLORS = ['#e8e8e8', '#222831', '#b71c1c', '#9e9e9e', '#0d47a1', '#2e7d32', '#f5f5f5', '#4e342e', '#37474f', '#c62828', '#fbc02d', '#546e7a'];
const SHIRTS = ['#e53935', '#1e88e5', '#43a047', '#fdd835', '#8e24aa', '#fb8c00', '#00897b', '#3949ab'];
const pick = a => a[Math.floor(Math.random() * a.length)];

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
    this.practice = this.manual ? new PracticeScore(e => this.emit('practice',e)) : null;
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

  on(fn) { this.listeners.push(fn); }
  emit(type, data) { for (const fn of this.listeners) fn(type, data); }

  mkVeh(lane, d, o = {}) {
    const v = {
      id: this.nid++, lane, d, v: o.v || 0, a: 0, len: o.len || 4.3 + Math.random() * 0.5, wid: 1.82,
      color: o.color || pick(COLORS), driver: o.driver ?? true, shirt: pick(SHIRTS),
      aggr: o.aggr || 0.92 + Math.random() * 0.12, cleared: new Set(), wait: 0, blink: 0,
      lat: laneCenter(this.m.segAt(d),lane === 'onc'), despawnAt: o.despawnAt ?? Infinity, kind: 'car', brake: false,
    };
    this.vehicles.push(v);
    return v;
  }
  free(d, r) { return !this.vehicles.some(v => v.lane !== 'onc' && Math.abs(v.d - d) < r); }
  nextTurnAfter(d) { const t = this.m.turns.find(t => t.dist > d + 5 && t.dir !== 'arrive'); return t ? t.dist - 3 : this.m.total - 5; }
  spawnFwd(d, v) { return this.mkVeh('fwd', d, { v: v ?? this.m.profileAt(d) * 0.8, despawnAt: this.nextTurnAfter(d) }); }

  sig(h) {
    const s = h.sig, C = s.G + s.Y + s.R + s.RY, tt = (this.t + s.off) % C;
    if (tt < s.G) return 'green';
    if (tt < s.G + s.Y) return 'yellow';
    if (tt < s.G + s.Y + s.R) return 'red';
    return 'redyellow';
  }
  busy(h) { return this.agents.some(a => a.hz === h.id && a.s < a.passS); }

  // --------------- controllers ---------------
  ctrlFwd(v, leader) {
    const m = this.m, d = v.d + v.len / 2, isEgo = v === this.ego; // front bumper
    let tv = m.profileAt(d) * (isEgo ? 1 : v.aggr);
    let stopAt = Infinity, reason = null, rh = null;
    const consider = (at, r, h) => { if (at < stopAt && at > d - 0.6) { stopAt = at; reason = r; rh = h; } };
    const cap = (at, vc) => { const g = at - d; if (g > 0) tv = Math.min(tv, Math.sqrt(vc * vc + 2 * 1.4 * Math.max(0, g))); };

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
          cap(h.stopDist, 0);
          if (!v.cleared.has(h.id)) {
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
      if (h.type !== 'signal') continue;
      const sp = (h.j ? h.j.dist : h.stopDist + 9) + 9;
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
    // Spawn only on mapped junction arms; never create phantom cross streets.
    const arms=h.j?.side || [];
    const arm=arms.filter(a=>a.inflow&&a.path?.length>1).sort((a,b)=>Math.abs(angDiff(armBrg,a.brg))-Math.abs(angDiff(armBrg,b.brg)))[0];
    if(!arm||Math.abs(angDiff(armBrg,arm.brg))>30)return;
    const incoming=new Line(arm.path);
    const sp=opts.v||7.5+Math.random()*2.5;
    const d0=Math.min(incoming.total, opts.eta?clamp(sp*opts.eta,15,65):45);
    if(d0<10)return;
    const inPoints=incoming.slice(0,d0).reverse();
    const m=this.m,j=h.j;
    const out=arms.filter(a=>a!==arm&&a.path?.length>1).sort((a,b)=>Math.abs(angDiff(arm.brg+180,a.brg))-Math.abs(angDiff(arm.brg+180,b.brg)))[0];
    const after=out?new Line(out.path).slice(0,40):m.line.slice(j.dist,Math.min(m.total,j.dist+35));
    const points=[...inPoints,...after.slice(1)];
    const path=new Line(points);
    if(path.total<d0+5)return;
    this.agents.push({ id:this.nid++,kind:'car',hz:h.id,path,s:0,L:path.total,v:sp,
      passS:Math.min(path.total,d0+6),delay:0,len:4.4,wid:1.82,color:pick(COLORS),shirt:pick(SHIRTS),driver:true });
  }
  spawnPed(h, eta = 6) {
    const side = Math.random() < 0.5 ? 1 : -1;
    const at=this.m.line.at(h.dist), width=(this.m.segAt(h.dist).width||6)+2;
    const start = local(at.p, at.brg, 0, side * width/2);
    this.agents.push({ id: this.nid++, kind: 'ped', hz: h.id, p0: start, brg: (at.brg - side * 90 + 360) % 360, s: 0, L: width,
      v: 1.2 + Math.random() * 0.4, passS: width-.5, delay: Math.max(0.5, eta - 5), color: pick(SHIRTS) });
  }
  spawnBike(t) {
    const d0=Math.max(0,t.dist-42), d1=Math.min(this.m.total,t.dist+10), end=t.dist-d0;
    this.agents.push({id:this.nid++,kind:'bike',hz:t.id,routeStart:d0,s:0,L:d1-d0,v:5.2+Math.random(),passS:end+3,delay:0,color:pick(SHIRTS)});
  }

  spawnLogic(dt) {
    const e = this.ego, m = this.m, dens = this.opts.density;
    if(dens===0)return;
    for (const h of m.hazards) {
      const g = h.stopDist - e.d;
      if (g > 85) break;
      if (h.rolled || g < 0 || g > 80) continue;
      h.rolled = true;
      const arms = h.j ? h.j.side.filter(a => a.inflow).map(a => a.brg) : [];
      const r = Math.random();
      const eta = g / Math.max(e.v * 0.75, 4) + (h.type === 'stop' ? 2.5 : 0.5);
      if (h.type === 'rvl' && h.j.rightArm && r < 0.6) this.spawnCross(h, h.j.rightArm.brg, { eta });
      else if ((h.type === 'stop' || h.type === 'give_way' || h.type === 'living_exit') && arms.length && r < 0.55) this.spawnCross(h, pick(arms), { eta });
      else if (h.type === 'roundabout' && r < 0.5) this.spawnCross(h, h.inBrg - 80, { v: 6, eta });
      else if (h.type === 'zebra' && r < 0.65) this.spawnPed(h, eta);
      else if (h.type === 'rail' && r < 0.4) h.closedUntil = this.t + 10 + Math.random() * 8;
    }
    for (const t of m.turns) {
      const g = t.dist - e.d;
      if (t.rolled || g < 0 || g > 95) continue;
      if (t.dir === 'left' && g < 95) {
        t.rolled = true;
        if (dens > 0 && !m.oneway(t.dist + 30) && Math.random() < 0.6 && t.dist + 75 < m.total)
          this.mkVeh('onc', t.dist + 75, { v: 8 });
      } else if (t.dir === 'right' && g < 60) {
        t.rolled = true;
        if (Math.random() < 0.5) this.spawnBike(t);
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
      if (d < m.total - 10 && !m.oneway(d) && !this.vehicles.some(o => o.lane === 'onc' && Math.abs(o.d - d) < 30))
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

    let manualPrev = e.d, steering = {lane:false,edge:false};
    for (const v of this.vehicles) {
      const c = ctl.get(v), prev = v.d;
      if(v===e && this.manual){
        if(this.input.cruise&&!this.input.brake){
          steering=driverStep(v,{...this.input,throttle:c.tv>v.v+.4,brake:false},dt,m.segAt(v.d));
          v.v=Math.min(v.v,Math.max(0,c.tv));
          if(c.stopAt<Infinity&&v.d+v.v*dt>c.stopAt&&v.d<=c.stopAt){v.d=c.stopAt;v.v=0;}
        }else steering=driverStep(v,this.input,dt,m.segAt(v.d));
        const leader=fwd[fwd.indexOf(v)+1];
        const maxD=leader ? leader.d-leader.len/2-v.len/2-1.6 : Infinity;
        let next=v.d+v.v*dt;
        if(next>maxD){
          if(v.v>1.5)this.practice.penalty('gap-'+leader.id,'Emergency assist: unsafe following distance',10);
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
      v.brake = a < -0.6 || (v.v < 0.05 && c.tv < 0.1);
      v.reason = c.reason; v.why = c.rh;
      const sg = m.segAt(v.d);
      const lat = laneCenter(sg,v.lane === 'onc');
      v.lat += clamp(lat - v.lat, -1.2 * dt, 1.2 * dt);
    }
    for (const a of this.agents) { if (a.delay > 0) a.delay -= dt; else a.s += a.v * dt; }
    this.agents = this.agents.filter(a => a.s < a.L);
    this.vehicles = this.vehicles.filter(v => v === e || (v.lane === 'fwd'
      ? v.d < v.despawnAt && v.d < m.total - 3 && v.d > e.d - 220
      : v.d > 2 && v.d > e.d - 90 && !m.oneway(v.d)));

    if(this.manual)this.practice.monitor(this,manualPrev,dt,steering);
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
        this.emit('approach', { h, state: h.sig ? this.sig(h) : null, busy: this.busy(h) });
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
    if(a.path)return routePose(a.path,a.s,1.35);
    if(a.routeStart!==undefined){const d=a.routeStart+a.s;return routePose(this.m.line,d,Math.max(0,(this.m.segAt(d).width||6)/2-.5));}
    return { p: move(a.p0, a.brg, a.s), h: a.brg };
  }
}
