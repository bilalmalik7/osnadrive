// Reproducible Unity JsonUtility DTO. All geometry is in metres, not degrees.
// Quantization is storage precision, NOT survey accuracy. Source data stays in data/osnabrueck.
import {readFile,mkdir,readdir,unlink,writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const cm=n=>Math.round(n*100)/100;
const vec=([x,y,z])=>({x:cm(x),y:cm(y),z:cm(z)});
const distinct=(a,b)=>a.x!==b.x||a.y!==b.y||a.z!==b.z;
const ring=points=>{const out=points.map(vec).filter((p,i,a)=>i===0||distinct(p,a[i-1]));if(out.length>1&&!distinct(out[0],out.at(-1)))out.pop();return out;};
const poly=(points,kind='',estimated=false)=>({vertices:ring(points),kind,estimated});
export function convertUnity(scene){
  if(scene.schema!==1||scene.route.length<2||scene.roadDeck.status!=='unverified')throw Error('Unsupported or invalid source scene');
  const route=scene.route.map(vec), startPosition=route[0];
  const delta={x:route[1].x-startPosition.x,y:0,z:route[1].z-startPosition.z},n=Math.hypot(delta.x,delta.z);
  if(n<.1)throw Error('Degenerate spawn');
  const layer=name=>scene.surfaces[name].map(p=>{if(p.rings.length!==1)throw Error('Polygon holes require explicit triangulation');return poly(p.rings[0],p.properties.kind||'',!!p.properties.estimated);}).filter(p=>p.vertices.length>=3);
  const segments=scene.segments.map(s=>({fromM:cm(s.fromM),toM:cm(s.toM),name:s.name||'',widthM:cm(s.widthM),limitKmh:s.speedLimitKmh||0,widthMapped:!!s.widthMapped,speedMapped:!!s.speedMapped,matched:!!s.matched,laneCount:s.lanes.explicit&&!s.lanes.ambiguous?s.lanes.slots.length:0,separatorOffsets:s.lanes.explicit&&!s.lanes.ambiguous?s.lanes.slots.slice(0,-1).map(l=>cm(l.right)):[]}));
  const buildings=[
    ...scene.buildings.official.map(b=>({id:String(b.id),official:true,height:0,footprint:[],surfaces:b.surfaces.map(s=>poly(s.vertices,s.kind)).filter(p=>p.vertices.length>=3)})),
    ...scene.buildings.fallback.map((b,i)=>{if(b.rings.length!==1)throw Error('Footprint holes require explicit triangulation');return {id:'fallback-'+i,official:false,height:cm(b.properties.height),footprint:ring(b.rings[0]),surfaces:[]};}).filter(b=>b.footprint.length>=3)
  ];
  return {schema:1,city:scene.city,routeId:scene.routeId,lengthMetres:cm(scene.lengthMetres),route,segments,roads:layer('road'),curbs:layer('curb'),paths:layer('paths'),buildings,
    hazards:scene.hazards.map(h=>({...h,id:String(h.id),position:vec(h.position),stopPosition:vec(h.stopPosition)})),
    startPosition,startForward:{x:delta.x/n,y:0,z:delta.z/n},originLatitude:scene.origin.latitude,originLongitude:scene.origin.longitude,
    roadDeckStatus:'Unverified flat road deck (training prototype, no surveyed elevation)',
    attribution:'© OpenStreetMap contributors (ODbL 1.0); '+(scene.source.lod2?.attribution??'')+'; simulated traffic and estimated lane/surface geometry.',
    sourceJson:JSON.stringify(scene.source)};
}
export async function writeUnityChunks(result,outDir){
  await mkdir(outDir,{recursive:true});
  for(const name of await readdir(outDir))if(/^pilot-\d+\.bytes$/.test(name))await unlink(join(outDir,name));
  const compressed=gzipSync(JSON.stringify(result),{level:9}), chunkSize=49152;
  for(let i=0;i<compressed.length;i+=chunkSize)await writeFile(join(outDir,'pilot-'+String(Math.floor(i/chunkSize)).padStart(3,'0')+'.bytes'),compressed.subarray(i,i+chunkSize));
  return compressed.length;
}
async function main(){
  const [input,output='unity/Assets/Resources/OsnaDrive/Pilot']=process.argv.slice(2);
  if(!input)throw Error('Usage: node scripts/export-unity-pilot.mjs ENGINE-SCENE.json [output-dir]');
  const data=convertUnity(JSON.parse(await readFile(input,'utf8')));
  const bytes=await writeUnityChunks(data,output);
  console.log(`Unity route ${data.routeId}: ${data.lengthMetres}m; ${data.roads.length} roads, ${data.buildings.length} buildings, ${data.hazards.length} hazards; ${bytes} compressed bytes`);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e);process.exitCode=1;});
