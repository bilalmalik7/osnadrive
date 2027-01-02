import {gunzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {validateCityManifest,validateCityRoute} from '../js/city-pack.js';
import {validateLod2Bundle} from '../js/lod2.js';
const manifestPath=process.argv[2]||'data/osnabrueck/manifest.json';
const manifest=validateCityManifest(JSON.parse(await readFile(manifestPath,'utf8')));
for(const route of manifest.routes){
 const file=join(dirname(manifestPath),'routes',route.id+'.json'+(route.encoding==='gzip'?'.gz':''));
 const bytes=await readFile(file);
 validateCityRoute(JSON.parse(route.encoding==='gzip'?gunzipSync(bytes):bytes),route);
 if(route.lod2){
  const lod2Bytes=await readFile(join(dirname(manifestPath),route.lod2));
  validateLod2Bundle(JSON.parse(gunzipSync(lod2Bytes)),route.id);
 }
 console.log('Validated',route.id);
}
console.log(`${manifest.city} version=${manifest.version}; ${manifest.routes.length} routes structurally validated. Field accuracy and licence rights require separate sign-off.`);
if(process.argv.includes('--release')&&manifest.routes.length<12){console.error('Release requires at least twelve validated direction-route bundles');process.exitCode=1;}
