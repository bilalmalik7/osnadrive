import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCityManifest,validateCityRoute,loadCityRoute} from '../js/city-pack.js';
import {gzipSync} from 'node:zlib';
const from=[52.27,8.04],to=[52.271,8.04],entry={id:'fixture',from,to};
const manifest={schema:1,city:'osnabrueck',version:'test-only',routes:[entry]};
const bundle={schema:1,id:'fixture',sources:[{name:'Synthetic test fixture (not real city data)',licence:'Test only',attribution:'Test fixture',retrieved:'2027-01-02',url:'https://example.invalid'}],routing:{code:'Ok',routes:[{geometry:{coordinates:[from.slice().reverse(),to.slice().reverse()]},legs:[{steps:[{}]}]}]},osm:{elements:[{type:'way',tags:{highway:'residential'},geometry:[{lat:from[0],lon:from[1]},{lat:to[0],lon:to[1]}]}]}};
test('city route is preferred only when matching and validated',async()=>{
 const requests=[];
 const result=await loadCityRoute(from,to,{fetcher:async url=>{requests.push(url);return {ok:true,json:async()=>url.endsWith('manifest.json')?manifest:bundle}}});
 assert.equal(result.version,'test-only');assert.equal(requests.length,2);
});
test('unmatched route does not fetch or fabricate geometry',async()=>{
 const requests=[];const result=await loadCityRoute(from,[52.278,8.04],{fetcher:async url=>{requests.push(url);return {ok:true,json:async()=>manifest}}});
 assert.equal(result,null);assert.equal(requests.length,1);
});
test('invalid path, absent provenance, remote endpoint or missing geometry rejected',()=>{
 assert.throws(()=>validateCityManifest({...manifest,routes:[{...entry,id:'../unsafe'}]}));
 assert.throws(()=>validateCityRoute({...bundle,sources:[]},entry));
 assert.throws(()=>validateCityRoute(bundle,{...entry,to:[52.29,8.04]}));
 assert.throws(()=>validateCityRoute({...bundle,osm:{elements:[]}},entry));
});

test('compressed pilot pack loads from a static host without relying on content encoding',async()=>{
 const m={...manifest,routes:[{...entry,encoding:'gzip'}]};
 for(const body of [gzipSync(JSON.stringify(bundle)),Buffer.from(JSON.stringify(bundle))]){
  const route=await loadCityRoute(from,to,{fetcher:async url=>url.endsWith('manifest.json')?new Response(JSON.stringify(m)):new Response(body)});
  assert.equal(route.id,'fixture');
 }
});

test('optional LoD2 model is loaded and provenance-validated without making route data depend on it',async()=>{
 const lod2Path='buildings/fixture.json.gz';
 const m={...manifest,routes:[{...entry,encoding:'gzip',lod2:lod2Path}]};
 const lod2={schema:1,city:'osnabrueck',horizontalCrs:'EPSG:4326',sourceHorizontalCrs:'EPSG:25832',
  sourceVerticalDatum:'EPSG:7837 DHHN2016 normal height',routes:['fixture'],retrieved:'2027-01-02',
  source:{name:'LGLN 3D-Gebäudemodell LoD2',licence:'CC BY 4.0',
   attribution:'Quelle: Auszug aus den Geodaten des Landesamtes für Geoinformation und Landesvermessung Niedersachsen, ©2027, CC BY 4.0, Daten geändert',
   datasetUrl:'https://ni-lgln-opengeodata.hub.arcgis.com/datasets/f5d8dace5aa6479f95147bee4f80a276/about',items:[{id:'LoD2_32_434_5792_1_ni',
    itemUrl:'https://lod.stac.lgln.niedersachsen.de/collections/lod2/items/LoD2_32_434_5792_1_ni',
    assetUrl:'https://lod2.s3.eu-de.cloud-object-storage.appdomain.cloud/LoD2_32_434_5792_1_ni.gml',sha256:'a'.repeat(64)}]},
  buildings:[{id:'building-1',sourceTile:'LoD2_32_434_5792_1_ni',groundElevationM:60,surfaces:[{type:'RoofSurface',coordinates:[[8,52,60],[8.001,52,60],[8,52.001,64],[8,52,60]]}]}]};
 const {gzipSync}=await import('node:zlib'),requests=[];
 const result=await loadCityRoute(from,to,{fetcher:async url=>{
  requests.push(url);
  if(url.endsWith('manifest.json'))return new Response(JSON.stringify(m));
  if(url.endsWith(lod2Path))return new Response(gzipSync(JSON.stringify(lod2)));
  return new Response(gzipSync(JSON.stringify(bundle)));
 }});
 assert.equal(result.lod2.buildings.length,1);
 assert.equal(requests.length,3);
 const warnings=[],originalWarn=console.warn;let invalid;
 console.warn=(...args)=>warnings.push(args);
 try{
  invalid=await loadCityRoute(from,to,{fetcher:async url=>{
   if(url.endsWith('manifest.json'))return new Response(JSON.stringify(m));
   if(url.endsWith(lod2Path))return new Response('bad source');
   return new Response(gzipSync(JSON.stringify(bundle)));
  }});
 }finally{console.warn=originalWarn;}
 assert.equal(invalid.id,'fixture');
 assert.equal(invalid.lod2,null);
 assert.equal(warnings.length,1);
});
