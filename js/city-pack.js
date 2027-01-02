// Versioned, self-hosted reference-city routes. A missing pack is not a fake route.
// Coordinates in the manifest use [latitude, longitude]; router geometry is [lon,lat].
import { hav } from './geo.js';
import { validateLod2Bundle } from './lod2.js';
export const CITY_PACK_URL='./data/osnabrueck/manifest.json';
const finitePoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;
const idOk=s=>typeof s==='string'&&/^[a-z0-9-]+$/.test(s);
export function validateCityManifest(m){
  if(m?.schema!==1||m.city!=='osnabrueck'||!Array.isArray(m.routes)||typeof m.version!=='string')throw new Error('Invalid city-pack manifest');
  const ids=new Set();
  for(const entry of m.routes){
    if(!idOk(entry.id)||ids.has(entry.id)||!finitePoint(entry.from)||!finitePoint(entry.to))throw new Error('Invalid city-pack route entry');
    if(entry.encoding!==undefined&&entry.encoding!=='gzip')throw new Error('Unsupported route encoding');
    if(entry.lod2!==undefined&&!/^buildings\/[a-z0-9][a-z0-9-]*\.json\.gz$/.test(entry.lod2))throw new Error('Invalid LGLN building bundle path');
    ids.add(entry.id);
  }
  return m;
}
export function validateCityRoute(pack,entry){
  if(pack?.schema!==1||pack.id!==entry.id||!Array.isArray(pack.sources)||!pack.sources.length)throw new Error('Invalid route bundle');
  for(const src of pack.sources){
    if(!src.name||!src.licence||!src.attribution||!src.retrieved||!/^https:\/\//.test(src.url||'')||!Number.isFinite(Date.parse(src.retrieved)))throw new Error('Missing source or licence provenance');
  }
  const route=pack.routing?.routes?.[0], coordinates=route?.geometry?.coordinates;
  if(pack.routing?.code!=='Ok'||!Array.isArray(coordinates)||coordinates.length<2||coordinates.some(p=>!finitePoint([p[1],p[0]]))||!route.legs?.[0]?.steps?.length)throw new Error('Invalid routing geometry');
  let length=0;for(let i=1;i<coordinates.length;i++)length+=hav(coordinates[i-1].slice().reverse(),coordinates[i].slice().reverse());
  if(length<30||length>12000||hav(entry.from,coordinates[0].slice().reverse())>120||hav(entry.to,coordinates.at(-1).slice().reverse())>120)throw new Error('Route geometry/endpoints out of specification');
  if(!Array.isArray(pack.osm?.elements)||!pack.osm.elements.some(e=>e.type==='way'&&e.tags?.highway&&e.geometry?.length>1))throw new Error('Missing mapped road data');
  return pack;
}
async function responseJson(response,compressed){
  if(!compressed)return response.json();
  const bytes=new Uint8Array(await response.arrayBuffer());
  const body=bytes[0]===31&&bytes[1]===139 ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(bytes);
  return body.json();
}
export async function loadCityRoute(a,b,{fetcher=globalThis.fetch,manifestURL=CITY_PACK_URL}={}){
  if(!finitePoint(a)||!finitePoint(b))return null;
  // Do not request a city manifest for Germany-wide searches.
  if([a,b].some(p=>p[0]<52.18||p[0]>52.38||p[1]<7.86||p[1]>8.23))return null;
  try{
    const r=await fetcher(manifestURL,{signal:AbortSignal.timeout(2500)});
    if(!r.ok)return null;
    const manifest=validateCityManifest(await r.json());
    const entry=manifest.routes.find(x=>hav(a,x.from)<12&&hav(b,x.to)<12);
    if(!entry)return null;
    const base=manifestURL.slice(0,manifestURL.lastIndexOf('/')+1);
    const rr=await fetcher(base+'routes/'+entry.id+'.json'+(entry.encoding==='gzip'?'.gz':''),{signal:AbortSignal.timeout(8000)});
    if(!rr.ok)return null;
    const data=await responseJson(rr,entry.encoding==='gzip');
    const pack=validateCityRoute(data,entry);
    let lod2=null;
    if(entry.lod2){
      try{
        const lr=await fetcher(base+entry.lod2,{signal:AbortSignal.timeout(10000)});
        if(!lr.ok)throw new Error(`LGLN building bundle request failed (${lr.status})`);
        lod2=validateLod2Bundle(await responseJson(lr,true),entry.id);
      }catch(err){console.warn('LGLN LoD2 scenery unavailable; using mapped OSM buildings',err);}
    }
    return {...pack,version:manifest.version,lod2};
  }catch(err){console.warn('City route bundle unavailable or invalid; falling back to live routing',err);return null;}
}
