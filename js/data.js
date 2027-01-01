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

export async function fetchRoute(a, b) {
  let lastErr;
  for (const base of ROUTERS) {
    try {
      const url = `${base}${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson&steps=true&annotations=nodes`;
      const r = await fetch(url);
      const j = await r.json();
      if (j.code === 'Ok' && j.routes && j.routes.length) return j;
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
  const key = 'osna-osm-v3-' + hash(ll);
  try { const c = localStorage.getItem(key); if (c) return JSON.parse(c); } catch { /* ignore */ }

  const hw = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|road';
  const q = `[out:json][timeout:120];
way(around:35,${ll})["highway"~"^(${hw})$"]->.w;
.w out body geom;
(
  node(w.w)(around:35,${ll})["highway"];
  node(w.w)(around:35,${ll})["railway"];
  node(w.w)(around:35,${ll})["crossing"];
  node(around:25,${ll})["highway"~"^(speed_camera|bus_stop)$"];
  node(around:40,${ll})["natural"="tree"];
);
out body;`;
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q) });
      if (!r.ok) { lastErr = new Error('Overpass ' + r.status); continue; }
      const j = await r.json();
      try { localStorage.setItem(key, JSON.stringify(j)); } catch { /* quota: ignore */ }
      return j;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Road data download failed');
}

export async function searchPlace(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=de&viewbox=${OSNA_VIEWBOX}&bounded=1&q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { headers: { 'Accept-Language': 'de,en' } });
  const j = await r.json();
  return j.map(x => ({ name: x.display_name.split(',').slice(0, 3).join(','), p: [+x.lat, +x.lon] }));
}

export async function reverseName(p) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=17&lat=${p[0]}&lon=${p[1]}`);
    const j = await r.json();
    const a = j.address || {};
    return [a.road, a.house_number].filter(Boolean).join(' ') || j.display_name?.split(',')[0] || 'Map point';
  } catch { return 'Map point'; }
}
