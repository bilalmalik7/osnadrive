// Shared geometry for map surfaces, lane positions and vehicle poses.
// OSM widths are metres when explicitly specified; otherwise these are estimates.
import { bearing, angDiff, local, clamp, hav, box } from './geo.js';
export function roadWidth(tags = {}) {
  const text = String(tags.width || tags['width:carriageway'] || '').trim();
  const measured = /^\d+(?:\.\d+)?(?:\s*m)?$/i.test(text) ? parseFloat(text) : NaN;
  if (Number.isFinite(measured) && measured >= 2 && measured <= 35) return { metres: measured, measured: true };
  const lanes = Number(tags.lanes);
  const one = ['yes','1','-1','true'].includes(tags.oneway) || tags.junction === 'roundabout' || tags.highway === 'motorway';
  const base = /motorway|trunk|primary|secondary|tertiary/.test(tags.highway || '') ? 3.4 : 3.0;
  const count = Number.isFinite(lanes) && lanes >= 1 && lanes <= 10 ? lanes : one || tags.highway === 'service' ? 1 : 2;
  return { metres: clamp(count * base, 3.1, 34), measured: false };
}
export function laneCenter(seg, oncoming = false) {
  const w = seg.width || roadWidth(seg.tags).metres;
  const lanes = seg.lanes > 0 ? seg.lanes : seg.oneway ? 1 : 2;
  if(lanes===1)return 0;
  if (seg.oneway) return lanes > 1 ? Math.max(0, w / 2 - w / lanes / 2) : 0;
  return (oncoming ? -1 : 1) * Math.max(0, w / 2 - w / Math.max(2, lanes) / 2);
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
  const tags=seg.tags||{},side=seg.fwd?'right':'left';
  const lane=tags['cycleway:'+side]??tags['cycleway:both']??tags.cycleway;
  const direction=tags['cycleway:'+side+':oneway']??tags['cycleway:both:oneway'];
  return ['lane','exclusive'].includes(lane)&&tags.bicycle!=='no'&&
    !(direction==='-1'&&seg.fwd)&&!(['yes','1','true'].includes(direction)&&!seg.fwd);
}
export function laneMarkingOffsets(seg){
  if(seg.tags?.lane_markings==='no'||!Number.isInteger(seg.lanes)||seg.lanes<2||seg.lanes>10)return [];
  const width=seg.width||6;
  return Array.from({length:seg.lanes-1},(_,i)=>-width/2+(i+1)*width/seg.lanes);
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
