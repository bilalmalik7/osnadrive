// Turns an OSRM route + OSM corridor data into a driving model:
// per-segment road info (limit, class, one-way), junctions, hazards, turns and a speed profile.
import { hav, bearing, angDiff, Line, proj, clamp } from './geo.js';

import { roadWidth } from './road.js';

const RANK = {
  motorway: 7, motorway_link: 6, trunk: 6, trunk_link: 5, primary: 5, primary_link: 4,
  secondary: 4, secondary_link: 3, tertiary: 3, tertiary_link: 2, unclassified: 2,
  residential: 2, road: 2, living_street: 1, service: 0,
};
const SCHOOL_CROSSING_RADIUS_M = 100;

function educationSite(e) {
  const amenity=e.tags?.amenity;
  if(!['school','kindergarten'].includes(amenity))return null;
  const geometry=e.type==='node'&&Number.isFinite(e.lat)&&Number.isFinite(e.lon)
    ? [[e.lat,e.lon]]
    : e.geometry?.map(p=>[p.lat,p.lon]).filter(p=>p.every(Number.isFinite));
  if(!geometry?.length)return null;
  const p=geometry.length===1?geometry[0]:[
    geometry.reduce((sum,q)=>sum+q[0],0)/geometry.length,
    geometry.reduce((sum,q)=>sum+q[1],0)/geometry.length,
  ];
  return {id:e.id,amenity,name:e.tags.name||'',geometry,p};
}

function hasMappedSign(tags, code) {
  return Object.entries(tags).some(([key,value])=>
    (key==='traffic_sign'||key.startsWith('traffic_sign:'))
    &&String(value).split(';').some(part=>part.trim()===code));
}

function distanceToEducationSite(p,site) {
  const ring=site.geometry;
  if(ring.length===1)return hav(p,ring[0]);
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [yi,xi]=ring[i],[yj,xj]=ring[j];
    if((yi>p[0])!==(yj>p[0])&&p[1]<(xj-xi)*(p[0]-yi)/(yj-yi)+xi)inside=!inside;
  }
  if(inside)return 0;
  let distance=Infinity;
  for(let i=1;i<ring.length;i++)distance=Math.min(distance,proj(p,ring[i-1],ring[i]).d);
  if(ring.length>2&&(ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1]))
    distance=Math.min(distance,proj(p,ring.at(-1),ring[0]).d);
  return distance;
}

export function parseLimit(tags, fwd) {
  const hw = tags.highway || '';
  const num = s => {
    if (!s) return null;
    if (/walk/i.test(s)) return 7;
    if (/none/i.test(s)) return 130;
    const m = String(s).match(/\d+/);
    if (!m) return null;
    return /mph/.test(s) ? Math.round(+m[0] * 1.609) : +m[0];
  };
  const v = num(tags[fwd ? 'maxspeed:forward' : 'maxspeed:backward']) || num(tags.maxspeed);
  if (v) return v;
  const z = [tags['zone:maxspeed'], tags['maxspeed:type'], tags['source:maxspeed'], tags['zone:traffic']].filter(Boolean).join(' ');
  if (/30/.test(z)) return 30;
  if (/20/.test(z)) return 20;
  if (/walk|living/.test(z)) return 7;
  if (/rural/.test(z)) return 100;
  if (/motorway/.test(z)) return 130;
  if (hw === 'living_street') return 7;
  if (hw.startsWith('motorway')) return 130;
  return 50;
}

// Vehicle-specific access takes precedence over general access. Conditional or
// destination-only restrictions remain unresolved: don't spawn background cars there.
function armAccess(tags, keys){
  const value=keys.map(k=>tags[k]).find(v=>v!==undefined);
  if(keys.some(k=>tags[k+':conditional']))return false;
  return value===undefined||['yes','permissive','designated'].includes(value);
}
function wayDirection(tags){
  const ow=tags.oneway;
  if(['no','0','false'].includes(ow))return 0;
  if(ow==='-1')return -1;
  if(['yes','1','true'].includes(ow)||tags.junction==='roundabout'||tags.highway==='motorway')return 1;
  return 0;
}
function mkSeg(hit) {
  const tags = hit ? hit.w.tags : {};
  const hw = tags.highway || 'road';
  const fwd = hit ? hit.fwd : true;
  const limit = parseLimit(tags, fwd);
  const width = roadWidth(tags);
  const speedMapped = [tags.maxspeed, tags[fwd ? 'maxspeed:forward' : 'maxspeed:backward'], tags['zone:maxspeed'], tags['maxspeed:type'], tags['source:maxspeed']].some(v=>v && /\d|walk|living|none|rural|motorway/i.test(v));
  let vdrive = limit / 3.6 * 0.97;
  if (hw === 'service') vdrive = Math.min(vdrive, 20 / 3.6);
  return {
    tags, hw, fwd, limit, vdrive, width: width.metres, measuredWidth: width.measured, speedMapped, matched: !!hit,
    rank: RANK[hw] ?? 2,
    name: tags.name || tags.ref || '',
    oneway: wayDirection(tags)!==0 || tags.junction === 'circular' || hw.startsWith('motorway'),
    rb: tags.junction === 'roundabout' || tags.junction === 'circular',
    living: hw === 'living_street',
    lanes: +tags.lanes || 0,
  };
}

function nearestWay(ways, a, b) {
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], brg = bearing(a, b);
  let best = 8, hit = null;
  for (const w of ways) {
    const g = w.geometry;
    for (let k = 1; k < g.length; k++) {
      const pa = [g[k - 1].lat, g[k - 1].lon], pb = [g[k].lat, g[k].lon];
      const r = proj(mid, pa, pb);
      if (r.d >= best) continue;
      const dd = Math.abs(angDiff(brg, bearing(pa, pb)));
      if (dd > 35 && dd < 145) continue;
      best = r.d; hit = { w, fwd: dd < 90 };
    }
  }
  return hit;
}

export function buildingFeatures(elements) {
  const buildings=[];
  for(const e of elements){
    if(e.type!=='way'||!e.geometry||!e.tags?.building||e.geometry.length<4)continue;
    const ring=e.geometry.map(p=>[p.lon,p.lat]);
    const first=ring[0],last=ring.at(-1);
    if(first[0]!==last[0]||first[1]!==last[1]||ring.flat().some(x=>!Number.isFinite(x)))continue;
    const explicit=parseFloat(e.tags.height), levels=parseFloat(e.tags['building:levels']);
    const height=clamp(Number.isFinite(explicit)&&explicit>1?explicit:Number.isFinite(levels)&&levels>0?levels*3.1:8.5,2.5,100);
    const color=['#c9b8a5','#c1bbb0','#d3c8b8','#b9ac9c','#c9c4bb','#b7a08a'][Math.abs(Number(e.id)||0)%6];
    buildings.push({type:'Feature',geometry:{type:'Polygon',coordinates:[ring]},properties:{height,color,estimated:!(explicit>1)&&!(levels>0)}});
  }
  return buildings;
}

export function buildModel(routeJson, osm, rng = Math.random) {
  const r = routeJson.routes[0];
  const coords = r.geometry.coordinates.map(c => [c[1], c[0]]);
  const line = new Line(coords);
  const N = coords.length, cum = line.cum;
  let ids = r.legs[0].annotation && r.legs[0].annotation.nodes;
  if (!ids || ids.length !== N) ids = null;

  const ways = [], pathWays=[], buildings = buildingFeatures(osm.elements), tagged = new Map(), educationSites=[];
  for (const e of osm.elements) {
    const site=educationSite(e);
    if(site)educationSites.push(site);
    if (e.type === 'way' && e.geometry && e.tags?.highway && e.nodes) {
      if(['footway','cycleway','pedestrian','path'].includes(e.tags.highway))pathWays.push(e);
      else if(RANK[e.tags.highway]!==undefined)ways.push(e);
    }
    else if (e.type === 'node' && e.tags) tagged.set(e.id, e);
  }
  const pair = new Map(), nodeWays = new Map();
  for (const w of ways) {
    w.nodes.forEach((n, k) => {
      if (!nodeWays.has(n)) nodeWays.set(n, []);
      nodeWays.get(n).push({ w, k });
      if (k) {
        pair.set(w.nodes[k - 1] + ',' + n, { w, fwd: true });
        pair.set(n + ',' + w.nodes[k - 1], { w, fwd: false });
      }
    });
  }

  // OSRM prints ids with 10 significant digits: ids >= 1e10 arrive rounded. Repair them from the OSM data.
  if (ids) {
    const pos = new Map();
    for (const w of ways) w.nodes.forEach((n, k) => pos.set(n, [w.geometry[k].lat, w.geometry[k].lon]));
    ids = ids.map((id, i) => {
      if (id < 1e10 || pos.has(id)) return id;
      let best = id, bd = 3;
      for (let c = id - 10; c <= id + 10; c++) {
        const q = pos.get(c);
        if (q) { const dd = hav(q, coords[i]); if (dd < bd) { bd = dd; best = c; } }
      }
      return best;
    });
  }

  // ---- segments
  const seg = [];
  for (let i = 0; i < N - 1; i++) {
    let hit = null;
    if (ids) {
      const a = ids[i], b = ids[i + 1];
      if (a === b && seg.length) { seg.push({...seg[seg.length - 1]}); continue; }
      hit = pair.get(a + ',' + b);
      if (!hit) {
        // nodes on the same way but not adjacent (OSM data newer than the router's)
        const wb = nodeWays.get(b) || [];
        for (const x of nodeWays.get(a) || []) {
          const y = wb.find(o => o.w === x.w);
          if (y) { hit = { w: x.w, fwd: y.k > x.k }; break; }
        }
      }
    }
    if (!hit) hit = nearestWay(ways, coords[i], coords[i + 1]);
    seg.push(mkSeg(hit));
  }
  if (!seg.length) seg.push(mkSeg(null));
  // OSRM step names and roundabout metadata remain available even if Overpass is offline.
  let stepStart=0;
  const steps=r.legs[0].steps||[];
  for(const step of steps){
    const stepEnd=stepStart+(Number(step.distance)||0);
    for(let i=0;i<seg.length;i++){
      const d=(cum[i]+cum[i+1])/2;
      if(d<stepStart||d>=stepEnd||seg[i].matched)continue;
      seg[i].name=step.name||step.ref||'';
      if(/roundabout|rotary/.test(step.maneuver?.type||'')){
        seg[i].oneway=true;seg[i].rb=true;seg[i].width=4;
      }
    }
    stepStart=stepEnd;
  }
  // Retain short mapped speed restrictions rather than smoothing them away.
  const segAt = d => seg[Math.min(line.idx(d), seg.length - 1)];

  // ---- junctions (need OSM node ids of the route)
  const junctions = [];
  if (ids) {
    for (let i = 1; i < N - 1; i++) {
      if (ids[i] === ids[i - 1]) continue;
      const list = nodeWays.get(ids[i]);
      if (!list || list.length < 1) continue;
      const p = coords[i];
      const backBrg = bearing(p, line.at(Math.max(0, cum[i] - 8)).p), outBrg = bearing(p, line.at(cum[i] + 8).p);
      const side = [];
      for (const { w, k } of list) {
        const rk = RANK[w.tags.highway];
        if (rk === undefined || rk < 1) continue;
        const carAllowed=armAccess(w.tags,['motorcar','motor_vehicle','vehicle','access']);
        const bikeAllowed=armAccess(w.tags,['bicycle','vehicle','access'])&&!w.tags.highway.startsWith('motorway');
        if(!carAllowed&&!bikeAllowed)continue;
        const dir=wayDirection(w.tags);
        const bikeDir=wayDirection({...w.tags,oneway:w.tags['oneway:bicycle']??w.tags.oneway});
        for (const nb of [k - 1, k + 1]) {
          if (nb < 0 || nb >= w.nodes.length) continue;
          const nid = w.nodes[nb];
          if (nid === ids[i - 1] || nid === ids[i + 1]) continue;
          const g = w.geometry[nb];
          const brg = bearing(p, [g.lat, g.lon]);
          if (Math.abs(angDiff(brg, backBrg)) < 20 || Math.abs(angDiff(brg, outBrg)) < 20) continue;
          const outward = nb === k + 1; // travel along way direction leaves the junction
          const inflow = carAllowed&&(dir===0||(dir===1&&!outward)||(dir===-1&&outward));
          const outflow = carAllowed&&(dir===0||(dir===1&&outward)||(dir===-1&&!outward));
          const bikeOutflow=bikeAllowed&&(bikeDir===0||(bikeDir===1&&outward)||(bikeDir===-1&&!outward));
          const path = [p]; let length=0;
          for(let index=nb;index>=0&&index<w.geometry.length&&length<85;index+=outward?1:-1){
            const q=[w.geometry[index].lat,w.geometry[index].lon];
            length+=hav(path.at(-1),q);path.push(q);
          }
          side.push({ brg, rank: rk, inflow, outflow, carAllowed, bikeAllowed, bikeOutflow, width:roadWidth(w.tags).metres, speedMps:Math.min(parseLimit(w.tags,!outward),parseLimit(w.tags,outward))/3.6, tags:w.tags, wayId:w.id, outward, name: w.tags.name || '', path });
        }
      }
      if (!side.length) continue;
      const si = seg[i - 1], so = seg[Math.min(i, seg.length - 1)];
      if (si.rb || so.rb) continue;
      const inBrg = bearing(line.at(Math.max(0, cum[i] - 10)).p, p);
      let rightArm = null;
      for (const a of side) {
        const rel = angDiff(inBrg, a.brg);
        a.rel = rel;
        if (rel > 25 && rel < 155 && a.inflow && (!rightArm || a.rank > rightArm.rank)) rightArm = a;
      }
      junctions.push({ i, dist: cum[i], p, inBrg, side, rightArm, maxSide: Math.max(...side.map(a => a.rank)), egoRank: si.rank });
    }
  }
  const jIdx = new Map(junctions.map(j => [j.i, j]));
  const jBetween = (a, b) => junctions.find(j => j.dist >= a && j.dist <= b);

  // ---- hazards
  let hid = 1;
  const H = [];
  const push = (type, dist, stopDist, extra = {}) => {
    if (stopDist < 6 || dist > line.total - 4) return null;
    const at = line.at(stopDist);
    const h = { id: hid++, type, dist, stopDist, p: at.p, inBrg: at.brg, ...extra };
    H.push(h);
    return h;
  };
  const dirOk = (tags, i) => {
    const d = tags['traffic_signals:direction'] || tags.direction;
    if (d !== 'forward' && d !== 'backward') return true;
    return (d === 'forward') === seg[Math.max(0, i - 1)].fwd;
  };
  const isZebra = t => t.crossing === 'zebra' || t.crossing_ref === 'zebra' || t['crossing:markings'] === 'zebra';

  const onRoute = new Set();
  if (ids) {
    for (let i = 0; i < N; i++) {
      const n = tagged.get(ids[i]);
      if (!n) continue;
      onRoute.add(n.id);
      const t = n.tags, dist = cum[i], isJ = jIdx.has(i);
      if (t.highway === 'traffic_signals') {
        if (!dirOk(t, i)) continue;
        const ahead = jBetween(dist - 1, dist + 45);
        const behind = jBetween(dist - 30, dist - 1);
        if (!ahead && behind && !t.crossing) continue; // belongs to the opposite direction
        const ped = !!t.crossing && !ahead;
        push(ped ? 'pedsignal' : 'signal', dist, isJ ? dist - 9 : dist - 1, { j: ahead });
      } else if (t.highway === 'stop' || t.highway === 'give_way') {
        if (!dirOk(t, i)) continue;
        const ahead = jBetween(dist - 1, dist + 40);
        if (!ahead) continue;
        push(t.highway, dist, isJ ? dist - 6 : dist - 0.5, { j: ahead });
        ahead.signed = true;
      } else if (t.highway === 'crossing' || t.crossing) {
        if (t.crossing === 'traffic_signals' || t['crossing:signals'] === 'yes') push('pedsignal', dist, dist - 3);
        else if (isZebra(t)) {
          const h=push('zebra', dist, dist - 3.5, {mappedTags:t});
          if(h){
            const nearest=educationSites.map(site=>({site,distance:distanceToEducationSite(h.p,site)}))
              .sort((a,b)=>a.distance-b.distance)[0];
            if(nearest?.distance<=SCHOOL_CROSSING_RADIUS_M)
              h.schoolSafety={mapped:true,siteId:nearest.site.id,amenity:nearest.site.amenity,name:nearest.site.name,distanceM:nearest.distance};
          }
        }
        else if (t.crossing !== 'no') push('crossing', dist, dist - 2);
      } else if (t.railway === 'level_crossing' || t.railway === 'crossing') {
        push('rail', dist, dist - 8);
      } else if (t.highway === 'mini_roundabout') {
        push('roundabout', dist, dist - 7, { mini: true });
      }
    }
  }
  // nodes not on the route line: cameras, bus stops (+ everything if node ids are unavailable)
  for (const n of tagged.values()) {
    if (onRoute.has(n.id)) continue;
    const t = n.tags, p = [n.lat, n.lon];
    if (t.highway === 'speed_camera') { const d = line.project(p, 25); if (d !== null) push('camera', d, d); }
    else if (t.highway === 'bus_stop') { const d = line.project(p, 20); if (d !== null) push('bus', d, d - 5, { name: t.name }); }
    else if (!ids) {
      const d = line.project(p, 3);
      if (d === null) continue;
      if (t.highway === 'traffic_signals') push('signal', d, d - 1);
      else if (t.highway === 'stop' || t.highway === 'give_way') push(t.highway, d, d - 0.5);
      else if (isZebra(t)) push('zebra', d, d - 3.5, {mappedTags:t});
      else if (t.railway === 'level_crossing') push('rail', d, d - 8);
    }
  }

  // roundabouts from way tags
  const rbExits = [];
  for (let i = 0; i < seg.length; i++) {
    if (seg[i].rb && (i === 0 || !seg[i - 1].rb)) {
      push('roundabout', cum[i], cum[i] - 2);
      let k = i; while (k < seg.length && seg[k].rb) k++;
      rbExits.push(cum[k]);
    }
  }

  // merge signal clusters (several signal nodes for one junction)
  H.sort((a, b) => a.stopDist - b.stopDist);
  const out = [];
  for (const h of H) {
    const sig = h.type === 'signal' || h.type === 'pedsignal';
    const dup = out.find(o => Math.abs(o.stopDist - h.stopDist) < (sig ? 35 : 20) &&
      (o.type === h.type || (sig && (o.type === 'signal' || o.type === 'pedsignal'))));
    if (dup) { if (h.type === 'signal') dup.type = 'signal'; continue; }
    out.push(h);
  }
  // signals control nearby junctions; zebras/crossings next to signals are covered by the light
  for (const h of out) {
    if (h.type !== 'signal' && h.type !== 'pedsignal') continue;
    const j = jBetween(h.stopDist - 5, h.stopDist + 40);
    if (j) { j.controlled = true; h.j = h.j || j; }
  }
  const hz = out.filter(h => !(h.type === 'crossing' && out.some(o => o.type === 'signal' && Math.abs(o.stopDist - h.stopDist) < 20)));

  // junction-derived rules (no sign/light in the data)
  for (const j of junctions) {
    if (j.controlled || j.signed || j.dist < 25 || j.dist > line.total - 20) continue;
    const si = seg[j.i - 1], so = seg[Math.min(j.i, seg.length - 1)];
    if (si.living && !so.living) { hz.push(mkH(j, 'living_exit', {inferred:true})); continue; }
    if (si.tags.priority_road === 'designated') continue;
    if (j.maxSide > j.egoRank && j.maxSide >= 2 && j.side.some(a => a.rank === j.maxSide && a.inflow)) hz.push(mkH(j, 'give_way', { inferred: true }));
    else if (j.egoRank <= 2 && j.maxSide <= 2 && j.rightArm) hz.push(mkH(j, 'rvl', {inferred:true}));
  }
  function mkH(j, type, extra = {}) {
    const sd = j.dist - 6, at = line.at(sd);
    return { id: hid++, type, dist: j.dist, stopDist: sd, p: at.p, inBrg: at.brg, j, ...extra };
  }
  hz.sort((a, b) => a.stopDist - b.stopDist);
  for (const h of hz) {
    if (h.type === 'signal' || h.type === 'pedsignal') {
      const ped = h.type === 'pedsignal';
      const G = ped ? 20 + rng() * 15 : 14 + rng() * 10, R = ped ? 9 + rng() * 4 : 14 + rng() * 10;
      h.sig = { G, Y: 3, R, RY: 1.5, off: rng() * (G + R + 4.5) };
    }
  }

  // ---- turns from OSRM steps
  const turns = [];
  let acc = 0;
  r.legs[0].steps.forEach((s, k) => {
    const m = s.maneuver, d0 = acc;
    acc += s.distance;
    if (k === 0 || m.type === 'depart') return;
    const loc = [m.location[1], m.location[0]];
    let best = Infinity, bd = Math.min(d0, line.total);
    for (let i = 0; i < N; i++) {
      if (Math.abs(cum[i] - d0) > 150) continue;
      const dd = hav(coords[i], loc);
      if (dd < best) { best = dd; bd = cum[i]; }
    }
    const mod = m.modifier || '', type = m.type;
    if (type === 'arrive') { turns.push({ id: 't' + k, type, dir: 'arrive', dist: line.total, name: s.name }); return; }
    if (/exit (roundabout|rotary)/.test(type)) return;
    const isRb = /roundabout|rotary/.test(type);
    const dir = isRb ? 'roundabout' : /left/.test(mod) ? 'left' : /right/.test(mod) ? 'right' : mod === 'uturn' ? 'uturn' : 'straight';
    if (dir === 'straight') return;
    if (/slight/.test(mod) && /new name|continue|notification|merge/.test(type)) return;
    const next = r.legs[0].steps[k] ;
    turns.push({
      id: 't' + k, type, mod, dir, dist: bd, exit: m.exit,
      name: next.name || next.ref || '', p: line.at(bd).p,
      inBrg: line.at(Math.max(0, bd - 12)).brg, sharp: /sharp/.test(mod), slight: /slight/.test(mod),
    });
  });

  // ---- speed profile (m/s at each vertex): limit, curvature, turns; then a braking pass
  const vmax = new Array(N);
  for (let i = 0; i < N; i++) {
    const a = seg[Math.max(0, i - 1)], b = seg[Math.min(i, seg.length - 1)];
    let v = Math.min(a.vdrive, b.vdrive);
    if (i > 0 && i < N - 1) {
      const th = Math.abs(angDiff(line.brg[i - 1], line.brg[i])) * Math.PI / 180;
      const L = Math.min(cum[i] - cum[i - 1], cum[i + 1] - cum[i], 18);
      if (th > 0.06 && L > 0.5) v = Math.min(v, Math.max(3.3, Math.sqrt(2.3 * L / th)));
    }
    vmax[i] = v;
  }
  for (const t of turns) {
    if (t.dir === 'arrive') continue;
    const cap = t.dir === 'right' ? (t.slight ? 7 : 4.3) : t.dir === 'left' ? (t.slight ? 7.5 : 5.2) : t.dir === 'uturn' ? 2.5 : 5;
    const i = line.idx(t.dist);
    for (const k of [i, i + 1]) if (k < N) vmax[k] = Math.min(vmax[k], cap);
  }
  vmax[N - 1] = 0;
  for (let i = N - 2; i >= 0; i--) vmax[i] = Math.min(vmax[i], Math.sqrt(vmax[i + 1] ** 2 + 2 * 1.4 * (cum[i + 1] - cum[i])));

  const profileAt = d => {
    const i = line.idx(d), seg2 = (cum[i + 1] - cum[i]) || 1, t = clamp((d - cum[i]) / seg2, 0, 1);
    return vmax[i] + (vmax[Math.min(i + 1, N - 1)] - vmax[i]) * t;
  };

  // limit change signs (only where the limit actually changes)
  const limitSigns = [];
  let last = null;
  for (let i = 0; i < seg.length; i++) {
    if (seg[i].speedMapped && seg[i].limit !== last) {
      const z = [seg[i].tags['zone:maxspeed'], seg[i].tags['maxspeed:type'], seg[i].tags['source:maxspeed']].join(' ');
      limitSigns.push({ dist: cum[i], limit: seg[i].limit, living: seg[i].living, zone: seg[i].limit === 30 && /zone/i.test(z) });
      last = seg[i].limit;
    } else if(!seg[i].speedMapped) last=null;
  }

  // priority-road signs: first unsigned junction where we are on the bigger road
  const prioritySigns = [];
  let lastPrio = -1e9;
  for (const j of junctions) {
    if (j.controlled || j.signed || seg[Math.max(0,j.i-1)].tags.priority_road !== 'designated') continue;
    if (j.dist - lastPrio > 400) prioritySigns.push({ dist: Math.max(8, j.dist - 25) });
    lastPrio = j.dist;
  }

  const trees = [...tagged.values()].filter(n => n.tags.natural === 'tree').map(n => [n.lat, n.lon]);
  const childWarningSigns=[...tagged.values()].filter(n=>hasMappedSign(n.tags,'DE:136')&&Number.isFinite(n.lat)&&Number.isFinite(n.lon))
    .map(n=>{
      const p=[n.lat,n.lon],dist=line.project(p,35);
      return dist===null?null:{id:n.id,p,dist,code:'DE:136',tags:n.tags,mapped:true};
    }).filter(Boolean);
  const parked = parkedCars({ seg, cum, total: line.total, hazards: hz, turns, junctions }, rng);

  const coverage = predicate => seg.reduce((sum,s,i)=>sum+(predicate(s)?cum[i+1]-cum[i]:0),0)/Math.max(1,line.total);
  return {
    line, coords, seg, roadWays: ways, pathWays, buildings, hazards: hz, turns, junctions, rbExits, limitSigns, prioritySigns, trees, parked, childWarningSigns,
    total: line.total, duration: r.duration, matched: coverage(s=>s.matched),
    measured: coverage(s=>s.measuredWidth),
    speedCoverage: coverage(s=>s.speedMapped),
    segAt, profileAt,
    limitAt: d => segAt(d).limit,
    oneway: d => segAt(d).oneway,
    nameAt: d => segAt(d).name,
  };
}

function sideParking(tags, side) {
  const v = tags[`parking:${side}`] ?? tags['parking:both'] ?? tags[`parking:lane:${side}`] ?? tags['parking:lane:both'];
  if (v === undefined) return null;
  if (/^(no|no_parking|no_stopping|separate|fire_lane|yes)$/.test(v) && v !== 'yes') return false;
  const o = tags[`parking:${side}:orientation`] ?? tags['parking:both:orientation'] ?? v;
  return /perpendicular|diagonal/.test(o) ? 'perp' : true;
}

// Parked cars along the kerb: from OSM parking tags, or sparse on residential streets without tags.
export function parkedCars(m, rng = Math.random) {
  const out = [];
  const near = (d, list, r) => list.some(x => Math.abs(x - d) < r);
  const jd = m.junctions.map(j => j.dist), td = m.turns.map(t => t.dist);
  const blocked = d => d < 30 || d > m.total - 25 || near(d, jd, 14) || near(d, td, 15) ||
    m.hazards.some(h => Math.abs(h.dist - d) < (h.type === 'signal' || h.type === 'pedsignal' ? 30 : h.type === 'bus' ? 18 : 11));
  const segAtD = d => { let lo = 0, hi = m.cum.length - 2; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (m.cum[mid] <= d) lo = mid; else hi = mid - 1; } return m.seg[Math.min(lo, m.seg.length - 1)]; };
  for (const side of [1, -1]) {
    let d = 20 + rng() * 10;
    while (d < m.total) {
      const s = segAtD(d);
      const wside = (side === 1) === s.fwd ? 'right' : 'left';
      let ok = sideParking(s.tags, wside);
      if (ok === null) ok = false;
      if (ok && !blocked(d)) {
        const perp = ok === 'perp';
        out.push({ d, side, perp, lat: side * ((s.width || 6) / 2 + (perp ? 2.2 : 1.05)) });
        d += (perp ? 2.6 : 5.3) + rng() * 2.2;
        if (rng() < 0.18) d += 6 + rng() * 14;
      } else d += 3;
    }
  }
  return out;
}
