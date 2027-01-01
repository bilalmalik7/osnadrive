// Network access: routing (OSRM), OSM road data (Overpass), place search (Nominatim).
import { hav } from './geo.js';

const ROUTERS = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
  'https://router.project-osrm.org/route/v1/driving/',
];
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const OSNA_VIEWBOX = '7.93,52.34,8.15,52.21';
const MAX_ROUTE_METRES=12000;
export const MAX_SNAP_METRES=120;

export async function fetchRoute(a, b) {
  const key='osna-route-v1-'+hash([...a,...b].map(n=>n.toFixed(6)).join(','));
  try{const c=JSON.parse(localStorage.getItem(key));if(c?.data&&Date.now()-c.timestamp<86400000)return c.data;}catch{}
  let lastErr;
  for (const base of ROUTERS) {
    try {
      const url = `${base}${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson&steps=true&annotations=nodes`;
      const r = await fetch(url,{signal:AbortSignal.timeout(18000)});
      const j = await r.json();
      if (j.code === 'Ok' && j.routes && j.routes.length) {
        const route=j.routes[0];
        if (route.distance<30) throw new Error('Choose a route at least 30 metres long.');
        if (route.distance>MAX_ROUTE_METRES) throw new Error('Choose a city practice route under 12 km.');
        if (j.waypoints?.some(w=>w.distance>MAX_SNAP_METRES)) throw new Error('A selected place is too far from a drivable road. Pick a point closer to the road.');
        if(!route.geometry?.coordinates || route.geometry.coordinates.length<2)throw new Error('Invalid route geometry.');
        try{localStorage.setItem(key,JSON.stringify({timestamp:Date.now(),data:j}));}catch{}
        return j;
      }
      lastErr = new Error(j.message || 'No route found');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Routing failed');
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// Road ways (with node lists + geometry) and traffic-relevant nodes in a corridor around the route.
export async function fetchOsm(coords) {
  const pts = [coords[0]];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += hav(coords[i - 1], coords[i]);
    if (acc >= 25) { pts.push(coords[i]); acc = 0; }
  }
  pts.push(coords[coords.length - 1]);
  const ll = pts.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join(',');
  const key = 'osna-osm-v6-' + hash(ll);
  try { const c = JSON.parse(localStorage.getItem(key)); if (c?.data && Date.now()-c.timestamp<86400000) return c.data; } catch { /* ignore */ }

  const hw = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|road|footway|cycleway|pedestrian|path';
  const south=Math.min(...coords.map(p=>p[0]))-.00045,north=Math.max(...coords.map(p=>p[0]))+.00045;
  const west=Math.min(...coords.map(p=>p[1]))-.00065,east=Math.max(...coords.map(p=>p[1]))+.00065;
  const box=[south,west,north,east].map(v=>v.toFixed(6)).join(',');
  const area=(north-south)*111*(east-west)*111*Math.cos((north+south)/2*Math.PI/180);
  const scope=area<8?box:'around:35,'+ll;
  const q = `[out:json][timeout:6];
way(${scope})["highway"~"^(${hw})$"]->.w;
.w out body geom;
(
  node(w.w)(${scope})["highway"];
  node(w.w)(${scope})["railway"];
  node(w.w)(${scope})["crossing"];
  node(${scope})["highway"~"^(speed_camera|bus_stop)$"];
);
out body;`;
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(7500) });
      if (!r.ok) { lastErr = new Error('Overpass ' + r.status); continue; }
      const j = await r.json();
      if (!Array.isArray(j.elements) || !j.elements.some(e=>e.type==='way'&&e.tags?.highway)) throw new Error('No road geometry returned');
      try { localStorage.setItem(key, JSON.stringify({timestamp:Date.now(),data:j})); } catch { /* quota: ignore */ }
      return j;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Road data download failed');
}

let lastGeocode=0;
async function geocode(url){
  const delay=Math.max(0,1100-(Date.now()-lastGeocode));
  lastGeocode=Date.now()+delay;
  if(delay)await new Promise(r=>setTimeout(r,delay));
  const r=await fetch(url,{headers:{'Accept-Language':'de,en'},signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw new Error('Place search unavailable');return r.json();
}
export async function searchPlace(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=de&viewbox=${OSNA_VIEWBOX}&addressdetails=1&q=${encodeURIComponent(q)}`;
  const j=await geocode(url);
  return j.map(x => ({ name: x.display_name.split(',').slice(0, 4).join(','), p: [+x.lat, +x.lon], country:x.address?.country_code }));
}

export async function reverseName(p) {
  try {
    const j = await geocode(`https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&zoom=17&lat=${p[0]}&lon=${p[1]}`);
    const a = j.address || {};
    return {name:[a.road, a.house_number,a.city||a.town||a.village].filter(Boolean).join(' ') || j.display_name?.split(',')[0] || 'Map point',country:a.country_code};
  } catch { return {name:'Map point',country:null}; }
}

export async function fetchBuildings(coords) {
  const lat=coords.map(p=>p[0]),lon=coords.map(p=>p[1]), margin=.0012;
  const south=Math.min(...lat)-margin,north=Math.max(...lat)+margin,west=Math.min(...lon)-margin,east=Math.max(...lon)+margin;
  const area=(north-south)*111*(east-west)*111*Math.cos((north+south)/2*Math.PI/180);
  if(area>5 || area<=0)return [];
  const key='osna-buildings-v1-'+hash([south,west,north,east].map(n=>n.toFixed(5)).join(','));
  try{const c=JSON.parse(localStorage.getItem(key));if(c?.data&&Date.now()-c.timestamp<86400000)return c.data;}catch{}
  const query=`[out:json][timeout:12];way["building"](${south},${west},${north},${east});out tags geom;`;
  try{
    const r=await fetch(OVERPASS[0],{method:'POST',body:'data='+encodeURIComponent(query),signal:AbortSignal.timeout(16000)});
    if(!r.ok)return [];
    const j=await r.json();const data=Array.isArray(j.elements)?j.elements:[];
    if(data.length)try{localStorage.setItem(key,JSON.stringify({timestamp:Date.now(),data}));}catch{}
    return data;
  }catch{return [];}
}
