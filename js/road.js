// Shared geometry for map surfaces, lane positions and vehicle poses.
// OSM widths are metres when explicitly specified; otherwise these are estimates.
import { bearing, angDiff, local, clamp, hav, box } from './geo.js';
const oneWay = tags => ['yes','1','-1','true'].includes(tags.oneway)||tags.junction==='roundabout'||tags.highway==='motorway';
const laneCount = (tags, oneway=oneWay(tags)) => {
  const lanes=Number(tags.lanes);
  return Number.isInteger(lanes)&&lanes>=1&&lanes<=10?lanes:oneway||tags.highway==='service'?1:2;
};
const parseMetres = v => /^\d+(?:\.\d+)?(?:\s*m)?$/i.test(String(v??'').trim()) ? parseFloat(v) : NaN;
// OSM left/right tags refer to the direction of the way, not the routed car.
// Side-specific tags supersede both/generic tags; contraflow occupies space
// even when it cannot supply a cyclist traveling in the learner's direction.
function taggedCycleLane(tags, side){
  const generic=tags.cycleway;
  const defaultSide=tags.oneway==='-1'?'left':'right';
  const fallback=!oneWay(tags)||side===defaultSide?generic:undefined;
  const kind=tags['cycleway:'+side]??tags['cycleway:both']??fallback;
  if(!['lane','exclusive'].includes(kind))return null;
  const raw=parseMetres(tags['cycleway:'+side+':width']??tags['cycleway:both:width']??tags['cycleway:width']);
  const measured=Number.isFinite(raw)&&raw>=.6&&raw<=4;
  return {width:measured?raw:1.7,measured,direction:tags['cycleway:'+side+':oneway']??tags['cycleway:both:oneway']??tags['cycleway:oneway']};
}
// Lane arrays are ordered left-to-right in the applicable travel direction.
// Never use a mismatched array to silently assign access/turns to another lane.
const laneKeys=['motorcar','motor_vehicle','vehicle','access','psv','bus','bicycle','turn'];
const denied=new Set(['no','private','customers','delivery','agricultural','forestry','destination']);
const allowed=new Set(['yes','designated','permissive']);
const countTag=(tags,key)=>{
  const n=Number(tags[key]);return tags[key]!==undefined&&Number.isInteger(n)&&n>=0&&n<=10?n:null;
};
const parseArray=value=>typeof value==='string'?value.toLowerCase().split('|').map(v=>v.trim()):null;
function classifySlot(values){
  const access=values.motorcar||values.motor_vehicle||values.vehicle||values.access||'';
  const carDenied=denied.has(access),carAllowed=allowed.has(access);
  // A designated bicycle lane with explicit motor access denial is a genuine
  // cycle-only slot. Designation alone can mean shared use.
  const bikeOnly=values.bicycle==='designated'&&carDenied;
  const busPreferred=values.bus==='designated'||values.psv==='designated';
  const busOnly=busPreferred&&!carAllowed;
  const kind=bikeOnly?'bike':busOnly?'bus':carDenied?'restricted':'motor';
  const turns=(values.turn||'').split(';').map(v=>v.trim()).filter(v=>v&&v!=='none');
  return {kind,eligible:!bikeOnly&&!busOnly&&!carDenied,turns,busPreferred,access,
    accessExplicit:!!access,bikeOnly};
}
const structureCache=new WeakMap();
function laneStructure(tags,count,one){
  const key=count+'|'+one, cached=structureCache.get(tags);
  if(cached?.has(key))return cached.get(key);
  const issues=[], group=[];
  const onedir=tags.oneway==='-1'?'backward':'forward';
  let f=countTag(tags,'lanes:forward'),b=countTag(tags,'lanes:backward'),both=countTag(tags,'lanes:both_ways')??0;
  let explicit=f!==null||b!==null||both>0;
  if(one){f=onedir==='forward'?count:0;b=onedir==='backward'?count:0;both=0;}
  else if(count===1&&f===null&&b===null){f=b=0;both=1;}
  else if(f!==null&&b===null)b=count-both-f;
  else if(b!==null&&f===null)f=count-both-b;
  else if(f===null&&b===null){f=Math.ceil((count-both)/2);b=count-both-f;}
  if(f<0||b<0||both<0||f+b+both!==count){
    issues.push('Directional lane counts disagree with lanes');f=Math.ceil(count/2);b=count-f;both=0;
  }
  if(!one&&laneKeys.some(k=>tags[k+':lanes']!==undefined)){
    issues.push('Undirected lane arrays on two-way road');explicit=true;
  }
  const parseGroup=(direction,n)=>{
    const entries={};
    for(const k of laneKeys){
      const arr=parseArray(tags[k+':lanes:'+direction]??(one&&direction===onedir?tags[k+':lanes']:undefined));
      if(arr){entries[k]=arr;explicit=true;}
    }
    const sizes=[...new Set(Object.values(entries).map(a=>a.length))];
    const max=Math.max(n,...sizes);
    // If explicit arrays contain extra *proven* cycle-only slots (often
    // excluded from lanes=*), retain them exactly once. Otherwise use only
    // arrays matching declared direction count, flagging all others.
    let actual=n;
    if(max>n&&max<=12&&sizes.length===1){
      const extra=Array.from({length:max},(_,i)=>classifySlot(Object.fromEntries(Object.entries(entries).map(([k,a])=>[k,a[i]])))).filter(s=>s.bikeOnly).length;
      if(extra===max-n)actual=max;
    }
    for(const [k,a] of Object.entries(entries))if(a.length!==actual)issues.push(k+':lanes:'+direction+' count mismatch');
    return Array.from({length:actual},(_,i)=>{
      const tagsAt=Object.fromEntries(Object.entries(entries).filter(([,a])=>a.length===actual).map(([k,a])=>[k,a[i]]));
      return {...classifySlot(tagsAt),osmDirection:direction};
    });
  };
  // Physical order in OSM forward view: backward lanes reversed, central
  // shared-turn lanes, then forward lanes.
  group.push(...parseGroup('backward',b).reverse());
  for(let i=0;i<both;i++)group.push({kind:count===1?'motor':'shared_turn',eligible:count===1,turns:[],osmDirection:'both',bikeOnly:false});
  group.push(...parseGroup('forward',f));
  const result={slots:group,issues,explicit,ambiguous:issues.length>0};
  if(!cached)structureCache.set(tags,new Map([[key,result]]));else cached.set(key,result);
  return result;
}
function physicalCrossSection(tags,count,one){
  const structure=laneStructure(tags,count,one);
  let left=taggedCycleLane(tags,'left'),right=taggedCycleLane(tags,'right');
  const source=structure.slots;
  const widths=source.map((slot,i)=>{
    if(!slot.bikeOnly)return {...slot,cycle:null};
    const edge=i===0?'left':i===source.length-1?'right':null;
    const tagged=edge==='left'?left:edge==='right'?right:null;
    if(edge==='left')left=null;
    if(edge==='right')right=null;
    return {...slot,cycle:tagged||{width:1.7,measured:false,direction:slot.osmDirection==='forward'?'yes':'-1'}};
  });
  return {...structure,slots:widths,left,right};
}
export function roadWidth(tags = {}) {
  const measured=parseMetres(tags.width||tags['width:carriageway']);
  if (Number.isFinite(measured) && measured >= 2 && measured <= 35) return { metres: measured, measured: true };
  const base = /motorway|trunk|primary|secondary|tertiary/.test(tags.highway || '') ? 3.4 : 3.0;
  const topology=physicalCrossSection(tags,laneCount(tags),oneWay(tags));
  const motor=topology.slots.filter(s=>!s.cycle).length;
  const extra=(topology.left?.width||0)+(topology.right?.width||0)+topology.slots.reduce((w,s)=>w+(s.cycle?.width||0),0);
  return { metres: clamp(Math.max(3.1,motor*base)+extra,3.1,35), measured:false };
}
export function cycleLaneLayout(seg){
  const tags=seg.tags||{}, width=seg.width||roadWidth(tags).metres, fwd=seg.fwd!==false;
  const count=Number.isInteger(seg.lanes)&&seg.lanes>0?seg.lanes:laneCount(tags,seg.oneway??oneWay(tags));
  const structure=physicalCrossSection(tags,count,seg.oneway??oneWay(tags));
  const physical=fwd?structure.slots:structure.slots.slice().reverse();
  const l=fwd?structure.left:structure.right,r=fwd?structure.right:structure.left;
  const cycles=[l,r,...physical.map(s=>s.cycle)].filter(Boolean);
  const motors=physical.filter(s=>!s.cycle).length;
  const explicit=cycles.reduce((w,s)=>w+(s.measured?s.width:0),0);
  const estimated=cycles.reduce((w,s)=>w+(!s.measured?s.width:0),0);
  const available=Math.max(0,width-motors*2.15-explicit);
  const scale=estimated?Math.min(1,available/estimated):1;
  const cycleWidth=s=>s?(s.measured?s.width:Math.max(.6,s.width*scale)):0;
  const motorWidth=Math.max(0,width-cycles.reduce((w,s)=>w+cycleWidth(s),0));
  const perMotor=motors?motorWidth/motors:0;
  let cursor=-width/2;
  const makeCycle=(s,w0,w1)=>({...s,width:cycleWidth(s),inner:w0,outer:w1,center:(w0+w1)/2});
  const externalLeft=l?{...makeCycle(l,cursor,cursor+cycleWidth(l)),outer:cursor,inner:cursor+cycleWidth(l)}:null;
  cursor+=cycleWidth(l);
  const slots=physical.map(s=>{
    const w=s.cycle?cycleWidth(s.cycle):perMotor;
    const direction=s.osmDirection==='both'?'both':(s.osmDirection==='forward')===fwd?'forward':'backward';
    const slot={kind:s.kind,eligible:s.eligible,direction,turns:s.turns,busPreferred:!!s.busPreferred,
      access:s.access||'',accessExplicit:!!s.accessExplicit,left:cursor,right:cursor+w,center:cursor+w/2,width:w};
    if(s.cycle)slot.cycle=makeCycle(s.cycle,cursor,cursor+w);
    cursor+=w;
    return slot;
  });
  const externalRight=r?makeCycle(r,cursor,cursor+cycleWidth(r)):null;
  // Edge cycle slots already accounted for in the explicit array are returned
  // via left/right for the existing renderer/actor API, not duplicated.
  const first=slots[0],last=slots.at(-1);
  const left=externalLeft||(first?.cycle?{...first.cycle,outer:first.left,inner:first.right}:null);
  const right=externalRight||(last?.cycle?{...last.cycle,inner:last.left,outer:last.right}:null);
  const motorLeft=left?left.inner:-width/2, motorRight=right?right.inner:width/2;
  return {left,right,motorLeft,motorRight,motorWidth:Math.max(0,motorRight-motorLeft),lanes:count,
    constrained:scale<1||motorWidth<motors*2.15,slots,issues:structure.issues,explicit:structure.explicit,ambiguous:structure.ambiguous};
}
// Public inspection API for rendering and QA. A topology with ambiguous
// arrays is not evidence for a lane-exclusive examination question.
export function laneTopology(seg){
  const {slots,issues,explicit,ambiguous}=cycleLaneLayout(seg);
  return {slots,issues,explicit,ambiguous};
}
function turnAllowed(slot,maneuver){
  if(!maneuver||!slot.turns.length)return true;
  const aliases=maneuver==='left'?['left','slight_left','sharp_left']:
    maneuver==='right'?['right','slight_right','sharp_right']:
    maneuver==='uturn'?['reverse']:['through','merge_to_left','merge_to_right'];
  return slot.turns.some(t=>aliases.includes(t));
}
function selectSlot(layout,oncoming,maneuver){
  const candidates=layout.slots.filter(s=>s.eligible&&(s.direction===(oncoming?'backward':'forward')||s.direction==='both'));
  const suitable=candidates.filter(s=>turnAllowed(s,maneuver));
  const matches=suitable.length?suitable:candidates;
  return oncoming?matches[0]:matches.at(-1);
}
export function laneCenter(seg,oncoming=false,maneuver=null){
  const layout=cycleLaneLayout(seg);
  // Preserve ordinary one-way single lane and unknown symmetric road behavior.
  // Never pick a designated bus/bike-only slot if an eligible slot exists.
  const slot=selectSlot(layout,oncoming,maneuver);
  return slot?.center??(layout.motorLeft+layout.motorRight)/2;
}
function desiredTurn(model,d,oncoming){
  if(oncoming)return null;
  const t=(model.turns||[]).find(t=>t.dist>=d&&t.dist-d<=90&&!t.slight&&['left','right','uturn'].includes(t.dir));
  return t?.dir||'through';
}
function travelLayout(seg,oncoming,maneuver,connection=false){
  const layout=cycleLaneLayout(seg), selected=selectSlot(layout,oncoming,maneuver);
  const target=selected?.center??(layout.motorLeft+layout.motorRight)/2;
  if(!layout.explicit||!selected||connection)return {...layout,target};
  // Keep the assisted car within the contiguous car-eligible region around
  // its selected slot (bus-only and internal bike lanes split the region).
  const eligible=s=>s.eligible&&(s.direction===(oncoming?'backward':'forward')||s.direction==='both');
  let first=layout.slots.indexOf(selected),last=first;
  while(first>0&&eligible(layout.slots[first-1]))first--;
  while(last+1<layout.slots.length&&eligible(layout.slots[last+1]))last++;
  const motorLeft=layout.slots[first].left,motorRight=layout.slots[last].right;
  return {...layout,target,motorLeft,motorRight,motorWidth:motorRight-motorLeft};
}
// Keep route-assistance from jumping laterally at abrupt mapped width changes.
// Narrowing is anticipated before the boundary; widening is not borrowed
// from the future. Interpolate targets geographically rather than by frames.
function turnConnection(model,d){
  // At a mapped junction the incoming/outgoing lane groups need not overlap
  // in the route-normal coordinate. Permit a smooth connection in that
  // junction only; this does not assert surveyed lane connector geometry.
  return (model.turns||[]).some(t=>!t.slight&&['left','right','uturn'].includes(t.dir)&&Math.abs(t.dist-d)<13);
}
export function routeLaneLayout(model,d,oncoming=false,window=25){
  const seg=model.segAt(d), maneuver=desiredTurn(model,d,oncoming), current=travelLayout(seg,oncoming,maneuver,turnConnection(model,d));
  let motorLeft=current.motorLeft,motorRight=current.motorRight;
  const line=model.line;
  if(!line?.cum||!model.seg?.length||!(window>0))return current;
  const i=line.idx(d),sign=oncoming?-1:1;
  // Look in the vehicle's travel direction for narrower cross-sections.
  for(let k=i+sign;k>=0&&k<model.seg.length;k+=sign){
    const boundary=oncoming?line.cum[k+1]:line.cum[k];
    const gap=Math.max(0,(boundary-d)*sign);
    if(gap>window)break;
    const upcoming=travelLayout(model.seg[k],oncoming,desiredTurn(model,boundary,oncoming),turnConnection(model,boundary)), weight=1-gap/window;
    motorLeft=Math.max(motorLeft,current.motorLeft+(upcoming.motorLeft-current.motorLeft)*weight);
    motorRight=Math.min(motorRight,current.motorRight+(upcoming.motorRight-current.motorRight)*weight);
  }
  // Weighted look-ahead means the target starts moving toward the next lane
  // before the curve or lane merge, while the actual bounds stay on asphalt.
  const forward=d+sign*Math.min(12,window*.5);
  const target=travelLayout(model.segAt(forward),oncoming,desiredTurn(model,forward,oncoming),turnConnection(model,forward)).target*.5+current.target*.5;
  if(motorLeft>motorRight){motorLeft=current.motorLeft;motorRight=current.motorRight;}
  return {...current,motorLeft,motorRight,motorWidth:motorRight-motorLeft,
    target:clamp(target,motorLeft,motorRight)};
}
// Only render sidewalks/cycleways from explicit tags or separately mapped paths.
export function sidewalkSides(tags={}){
  const yes=v=>['yes','both','designated'].includes(v);
  return [-1,1].filter(side=>{
    const name=side<0?'left':'right', specific=tags['sidewalk:'+name];
    if(specific!==undefined)return yes(specific);
    if(tags['sidewalk:both']!==undefined)return yes(tags['sidewalk:both']);
    return tags.sidewalk==='both'||tags.sidewalk===name;
  });
}
// The painted lane, spawning and question eligibility must use the same tags.
export function hasRightCycleLane(seg){
  const tags=seg.tags||{},fwd=seg.fwd!==false, lane=cycleLaneLayout(seg).right;
  return !!lane&&tags.bicycle!=='no'&&
    !(lane.direction==='-1'&&fwd)&&!(['yes','1','true'].includes(lane.direction)&&!fwd);
}
export function laneMarkingOffsets(seg){
  if(seg.tags?.lane_markings==='no'||!Number.isInteger(seg.lanes)||seg.lanes<2||seg.lanes>10)return [];
  const layout=cycleLaneLayout(seg);
  return layout.slots.slice(0,-1).map(s=>s.right);
}
// Smooth heading and position at vertices in a small window. The route distance
// remains the OSRM distance; corners are rounded by at most a few metres.
export function routePose(line, distance, lateral = 0, reverse = false) {
  const d = clamp(distance, 0, line.total);
  const a = line.at(Math.max(0, d - 2.4)).p, b = line.at(d).p, c = line.at(Math.min(line.total, d + 2.4)).p;
  const heading = hav(a, c) > 0.05 ? bearing(a, c) : line.at(d).brg;
  const center = [(a[0] + 6*b[0] + c[0])/8, (a[1] + 6*b[1] + c[1])/8];
  return { p: local(center, heading, 0, lateral), h: (heading + (reverse ? 180 : 0)) % 360 };
}
// Geodesic road surface from the same route centerline that vehicles follow.
// At vertices use a capped miter to prevent exaggerated spikes on sharp turns.
export function ribbon(coords, width) {
  if (coords.length < 2) return null;
  const pts = coords.filter((p, i) => !i || hav(p, coords[i-1]) > .05);
  if (pts.length < 2) return null;
  const left = [], right = [];
  for (let i=0; i<pts.length; i++) {
    const incoming = i ? bearing(pts[i-1], pts[i]) : bearing(pts[i], pts[i+1]);
    const outgoing = i < pts.length-1 ? bearing(pts[i], pts[i+1]) : incoming;
    const turn = angDiff(incoming, outgoing), bis = (incoming + turn/2 + 360)%360;
    const off = width/2 / Math.max(.65, Math.cos(turn*Math.PI/360));
    left.push(local(pts[i], bis, 0, -off).reverse());
    right.push(local(pts[i], bis, 0, off).reverse());
  }
  const ring = [...left, ...right.reverse(), left[0]];
  return {type:'Polygon',coordinates:[ring]};
}
export function roadSurface(model) {
  const surface = [], curb = [], paths=[];
  // Use short overlapping road strips rather than a self-intersecting ribbon at U-turns.
  const strip = (a,b,w) => ({type:'Polygon',coordinates:[box(a,bearing(a,b),-.6,hav(a,b)+.6,-w/2,w/2)]});
  const joint=(p,w)=>({type:'Polygon',coordinates:[Array.from({length:13},(_,i)=>local(p,(i%12)*30, w/2,0).reverse())]});
  const add = (points, width) => {
    const put=(arr,g)=>arr.push({type:'Feature',properties:{},geometry:g});
    for(let i=1;i<points.length;i++){
      if(hav(points[i-1],points[i])<.05)continue;
      put(surface,strip(points[i-1],points[i],width));
      put(curb,strip(points[i-1],points[i],width+1.4));
      if(i<points.length-1){put(surface,joint(points[i],width));put(curb,joint(points[i],width+1.4));}
    }
  };
  // Adjacent mapped roads provide the junction geometry; route surfaces
  // are generated from the routed centerline to keep car/road alignment.
  const pathStrip=(a,b,left,right,kind,estimated)=>paths.push({type:'Feature',properties:{kind,estimated},geometry:{type:'Polygon',coordinates:[box(a,bearing(a,b),-.3,hav(a,b)+.3,left,right)]}});
  for(const w of model.pathWays||[]){
    if(w.tags.tunnel==='yes'||+w.tags.layer)continue;
    const measured=parseFloat(w.tags.width),width=Number.isFinite(measured)&&measured>=.6&&measured<=12?measured:w.tags.highway==='cycleway'?2.2:1.6;
    const pts=w.geometry.map(p=>[p.lat,p.lon]);
    for(let i=1;i<pts.length;i++)if(hav(pts[i-1],pts[i])>.05)pathStrip(pts[i-1],pts[i],-width/2,width/2,w.tags.highway==='cycleway'?'cycle':'foot',width!==measured);
  }
  for (const w of model.roadWays || []) {
    if (w.tags.bridge === 'yes' || w.tags.tunnel === 'yes' || +w.tags.layer) continue;
    if (w.geometry?.length > 1){
      const pts=w.geometry.map(p=>[p.lat,p.lon]),width=roadWidth(w.tags).metres;
      add(pts,width);
      for(const side of sidewalkSides(w.tags)){
        const key='sidewalk:'+(side<0?'left':'right')+':width',measured=parseFloat(w.tags[key]||w.tags['sidewalk:both:width']);
        const sw=Number.isFinite(measured)&&measured>=.5&&measured<=8?measured:1.8;
        const lo=side<0?-width/2-sw:-(-width/2),hi=side<0?-width/2:width/2+sw;
        for(let i=1;i<pts.length;i++)if(hav(pts[i-1],pts[i])>.05)pathStrip(pts[i-1],pts[i],lo,hi,'foot',sw!==measured);
      }
    }
  }
  let start=0;
  for(let i=1;i<=model.seg.length;i++){
    if(i<model.seg.length && model.seg[i].width===model.seg[start].width) continue;
    // Extend runs slightly at the joints so there are no asphalt gaps.
    const d0=Math.max(0,model.line.cum[start]-.65),d1=Math.min(model.total,model.line.cum[i]+.65);
    add(model.line.slice(d0,d1),model.seg[start].width || 6);
    start=i;
  }
  return {surface:{type:'FeatureCollection',features:surface},curb:{type:'FeatureCollection',features:curb},paths:{type:'FeatureCollection',features:paths}};
}
