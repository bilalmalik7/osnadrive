import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCityManifest,validateCityRoute,loadCityRoute} from '../js/city-pack.js';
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
 const {gzipSync}=await import('node:zlib');
 const m={...manifest,routes:[{...entry,encoding:'gzip'}]};
 for(const body of [gzipSync(JSON.stringify(bundle)),Buffer.from(JSON.stringify(bundle))]){
  const route=await loadCityRoute(from,to,{fetcher:async url=>url.endsWith('manifest.json')?new Response(JSON.stringify(m)):new Response(body)});
  assert.equal(route.id,'fixture');
 }
});
