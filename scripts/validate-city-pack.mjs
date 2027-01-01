import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {validateCityManifest,validateCityRoute} from '../js/city-pack.js';
const manifestPath=process.argv[2]||'data/osnabrueck/manifest.json';
const manifest=validateCityManifest(JSON.parse(await readFile(manifestPath,'utf8')));
for(const route of manifest.routes){
 const file=join(dirname(manifestPath),'routes',route.id+'.json');
 validateCityRoute(JSON.parse(await readFile(file,'utf8')),route);
 console.log('Validated',route.id);
}
console.log(`${manifest.city} version=${manifest.version}; ${manifest.routes.length} routes structurally validated. Field accuracy and licence rights require separate sign-off.`);
if(process.argv.includes('--release')&&manifest.routes.length<6){console.error('Release requires at least six validated route bundles');process.exitCode=1;}
