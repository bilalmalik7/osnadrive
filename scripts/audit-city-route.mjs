// Headless integration audit of imported real-route bundles, not a field survey.
import {gunzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {validateCityManifest,validateCityRoute} from '../js/city-pack.js';
import {buildModel} from '../js/analyze.js';
import {World} from '../js/sim.js';
import {inputState} from '../js/practice.js';
import {hav} from '../js/geo.js';
const manifestPath=process.argv[2]||'data/osnabrueck/manifest.json';
const manifest=validateCityManifest(JSON.parse(await readFile(manifestPath,'utf8')));
const pct=n=>Math.round(n*1000)/10;
const rounded=n=>Math.round(n*10)/10;
let failed=false;
const orig=Math.random;
Math.random=()=>.5;
try {
 for(const entry of manifest.routes){
  const bytes=await readFile(join(dirname(manifestPath),'routes',entry.id+'.json'+(entry.encoding==='gzip'?'.gz':'')));
  const pack=validateCityRoute(JSON.parse(entry.encoding==='gzip'?gunzipSync(bytes):bytes),entry);
  const model=buildModel(pack.routing,pack.osm,()=>.5);
  const m= model;
  const coverage={roadMatchPct:pct(m.matched),explicitWidthPct:pct(m.measured),explicitSpeedPct:pct(m.speedCoverage),explicitLaneCountPct:pct(m.seg.reduce((n,s,i)=>n+(Number.isInteger(s.lanes)&&s.lanes>0?(m.line.cum[i+1]??m.total)-m.line.cum[i]:0),0)/m.total)};
  const hazards={};for(const h of m.hazards){const key=h.type+(h.inferred?' (inferred)':'');hazards[key]=(hazards[key]||0)+1;}
  const runs=[];
  for(const manual of [false,true]){
   const w=new World(buildModel(pack.routing,pack.osm,()=>.5),{density:0,manual,input:{...inputState(),cruise:manual}});
   let invalid=false,maxV=0,steps=0;
   for(;steps<45000&&!w.done;steps++){
    w.step(.04);maxV=Math.max(maxV,w.ego.v);
    if(!Number.isFinite(w.ego.d)||!Number.isFinite(w.ego.v)||!w.pose(w.ego).p.every(Number.isFinite)){invalid=true;break;}
   }
   runs.push({mode:manual?'assisted':'guided',complete:w.done&&!invalid,distanceM:rounded(w.ego.d),simSeconds:rounded(w.t),maxKmh:rounded(maxV*3.6),invalid});
  }
  const result={id:entry.id,distanceM:rounded(m.total),snapStartM:rounded(hav(entry.from,m.line.c[0])),snapEndM:rounded(hav(entry.to,m.line.c.at(-1))),coverage,hazards,turns:m.turns.length,runs};
  console.log(JSON.stringify(result));
  if(m.matched<.99||runs.some(r=>!r.complete))failed=true;
 }
}finally{Math.random=orig;}
if(failed)process.exitCode=1;
