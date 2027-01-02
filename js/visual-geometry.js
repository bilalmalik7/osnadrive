// Pure rendering geometry. These dimensions depict the simulation model, not
// surveyed road paint or a specific vehicle manufacturer model.
import {clamp, D2R, local, move} from './geo.js';
import {cycleLaneLayout} from './road.js';

// MapLibre's perspective camera is approximately 1.5 viewport heights away
// from its view center. For the driver view, this gives a ~1.55 m eye height
// on the simulation's flat road plane (absolute deck elevation remains unknown).
const CAMERAS = {
  driver: {pitch:85, dist:17.8, fwd:.65, side:-.33},
  chase: {pitch:68, dist:38, fwd:-32, side:0},
  drone: {pitch:42, dist:150, fwd:-80, side:0},
  top: {pitch:0, dist:220, fwd:0, side:0},
};
export function cameraGeometry(mode,p,vehicleHeading,viewHeading,viewportHeight){
  const cfg=CAMERAS[mode];
  if(!cfg)return null;
  const eye=local(p,vehicleHeading,cfg.fwd,cfg.side);
  const target=move(eye,viewHeading,cfg.dist*Math.sin(cfg.pitch*D2R));
  const mpp=cfg.dist/(1.5*Math.max(1,viewportHeight));
  const metres0=40075016.7*Math.cos(p[0]*D2R)/512;
  const zoom=clamp(Math.log2(metres0/mpp),3,24);
  return {eye,target,zoom,pitch:cfg.pitch,eyeHeight:cfg.dist*Math.cos(cfg.pitch*D2R)};
}

// Keep OSM building footprints in areas missing official LoD2 geometry. A
// bounding-box overlap is a conservative deduplication heuristic, not a survey.
export function unmappedBuildingFallback(features,buildings){
  const bounds=points=>{let b=[Infinity,Infinity,-Infinity,-Infinity];for(const p of points){b[0]=Math.min(b[0],p[0]);b[1]=Math.min(b[1],p[1]);b[2]=Math.max(b[2],p[0]);b[3]=Math.max(b[3],p[1]);}return b;};
  const official=(buildings||[]).map(b=>bounds(b.surfaces.flatMap(s=>s.coordinates)));
  return (features||[]).filter(f=>{const b=bounds(f.geometry.coordinates[0]);return !official.some(o=>b[0]<o[2]&&b[2]>o[0]&&b[1]<o[3]&&b[3]>o[1]);});
}

// Scale the displayed footprint to the lengths used by the collision/routing
// simulation. Height changes modestly with overall body scale; tyres stay on y=0.
export function vehicleVisualScale(model, vehicle){
  const ratio=(target,base)=>Number.isFinite(target)&&target>0&&Number.isFinite(base)&&base>0?target/base:1;
  const x=ratio(vehicle?.wid,model?.w),z=ratio(vehicle?.len,model?.l);
  return [x,Math.sqrt(x*z),z];
}

// Return only markings supported by the mapped lane layout. Lane positions are
// estimated when width is untagged; paint colour is used only when explicitly tagged.
const COLOURS={red:'#a66a60',green:'#607e69',blue:'#657c99'};
const cycleColour=(seg,side)=>{
  const t=seg.tags||{},physical=seg.fwd===false?(side==='right'?'left':'right'):side;
  return COLOURS[String(t[`cycleway:${physical}:surface:colour`]??t[`cycleway:${physical}:colour`]??t['cycleway:both:surface:colour']??t['cycleway:both:colour']??t['cycleway:surface:colour']??'').toLowerCase()]??null;
};
export function lanePaintPlan(seg){
  const t=seg.tags||{};
  if(t.lane_markings==='no')return [];
  const layout=cycleLaneLayout(seg),out=[];
  const stripe=(k, w, off, c)=>{
    if(!Number.isFinite(off)||!Number.isFinite(w)||w<=0)return;
    if(k!=='bike'&&out.some(x=>x.k!=='bike'&&Math.abs(x.off-off)<.025))return;
    out.push(c?{k,w,off,c}:{k,w,off});
  };
  const ordinary=t.lane_markings==='yes'||(seg.rank>=3&&!seg.rb&&Number.isInteger(seg.lanes)&&seg.lanes>=2);
  // Dedicated lane boundaries are not generic motor-lane dashes. Arrows or BUS
  // stencils would imply specific surveyed paint, so they are not manufactured.
  for(let i=1;i<layout.slots.length;i++){
    const a=layout.slots[i-1],b=layout.slots[i];
    const reserved=!layout.ambiguous&&(['bike','bus','restricted'].includes(a.kind)||['bike','bus','restricted'].includes(b.kind));
    if(reserved||ordinary)stripe(reserved?'solid':'dash',.12,a.right);
  }
  if(ordinary){
    if(!layout.right)stripe('solid',.12,layout.motorRight-.15);
    if(!layout.left)stripe('solid',.12,layout.motorLeft+.15);
  }
  for(const side of ['left','right']){
    const lane=layout[side];if(!lane)continue;
    stripe('solid',.12,lane.inner);
    const c=cycleColour(seg,side);
    if(c)stripe('bike',Math.max(.3,lane.width-.12),lane.center,c);
  }
  return out;
}

// Remove paint in the geometrically unresolved area of a mapped nontrivial
// junction; this avoids dashed lines being painted across crossing traffic.
export function lanePaintIntervals(model,d0,d1){
  const gaps=(model.junctions||[]).filter(j=>Number.isFinite(j.dist)&&j.maxSide>=2).map(j=>{
    const radius=clamp((model.segAt(j.dist)?.width||6)*.5+1,3,7);
    return [j.dist-radius,j.dist+radius];
  }).filter(([a,b])=>b>d0&&a<d1).sort((a,b)=>a[0]-b[0]);
  const out=[];let cursor=d0;
  for(const [a,b] of gaps){
    if(a-cursor>1)out.push([cursor,Math.min(a,d1)]);
    cursor=Math.max(cursor,b);
  }
  if(d1-cursor>1)out.push([cursor,d1]);
  return out;
}
