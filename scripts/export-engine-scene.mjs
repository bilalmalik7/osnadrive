// Engine-neutral metric scene contract for future Unity import. No dependency
// on Unity Editor; this is a data export, not a Unity build or road-deck survey.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildModel} from '../js/analyze.js';
import {roadSurface,laneTopology} from '../js/road.js';
import {validateCityManifest,validateCityRoute} from '../js/city-pack.js';
import {validateLod2Bundle} from '../js/lod2.js';
import {unmappedBuildingFallback} from '../js/visual-geometry.js';
const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const readJson=async path=>JSON.parse(path.endsWith('.gz')?gunzipSync(await readFile(path)):await readFile(path,'utf8'));
export function metricProjector(origin){
  const r=Math.PI/180,lonScale=111320*Math.cos(origin[0]*r),latScale=110574;
  return ([lat,lon],height=0)=>[(lon-origin[1])*lonScale,height,(lat-origin[0])*latScale];
}
export function exportScene(pack,entry,lod2=null){
  validateCityRoute(pack,entry);if(lod2)validateLod2Bundle(lod2,entry.id);
  const model=buildModel(pack.routing,pack.osm,()=>.5),origin=model.line.at(model.total/2).p;
  const xyz=metricProjector(origin),polygons=roadSurface(model),ring=coords=>coords.map(([lon,lat])=>xyz([lat,lon]));
  const convert=f=>({rings:f.geometry.coordinates.map(ring),properties:f.properties});
  const footprints=unmappedBuildingFallback(model.buildings,lod2?.buildings);
  return {schema:1,city:'osnabrueck',routeId:entry.id,origin:{latitude:origin[0],longitude:origin[1]},frame:'local metric approximation: X east, Y up, Z north',roadDeck:{status:'unverified',elevationApplied:false,renderPlaneY:0},source:{osm:pack.sources,lod2:lod2?.source??null},
    lengthMetres:model.total,route:model.coords.map(p=>xyz(p)),segments:model.seg.map((s,i)=>({fromM:model.line.cum[i],toM:model.line.cum[i+1],name:s.name,widthM:s.width,widthMapped:s.measuredWidth,speedLimitKmh:s.limit,speedMapped:s.speedMapped,matched:s.matched,laneCount:s.lanes||null,lanes:laneTopology(s)})),
    surfaces:{road:polygons.surface.features.map(convert),curb:polygons.curb.features.map(convert),paths:polygons.paths.features.map(convert)},
    hazards:model.hazards.map(h=>({id:h.id,kind:h.type,position:xyz(model.line.at(h.dist).p),stopPosition:xyz(model.line.at(h.stopDist).p),mapped:!h.inferred,simulatedTiming:!!h.sig})),
    buildings:{fallback:footprints.map(convert),official:(lod2?.buildings||[]).map(b=>({id:b.id,sourceTile:b.sourceTile,groundElevationM:b.groundElevationM,surfaces:b.surfaces.map(s=>({kind:s.type,vertices:s.coordinates.map(([lon,lat,z])=>xyz([lat,lon],z-b.groundElevationM))}))}))}};
}
async function main(){
  const id=process.argv[2],out=process.argv[3];if(!id||!out)throw Error('Usage: node scripts/export-engine-scene.mjs ROUTE-ID OUTPUT.json');
  const base=join(ROOT,'data/osnabrueck'),manifest=validateCityManifest(await readJson(join(base,'manifest.json'))),entry=manifest.routes.find(e=>e.id===id);if(!entry)throw Error('Unknown route '+id);
  const pack=await readJson(join(base,'routes',entry.id+'.json'+(entry.encoding==='gzip'?'.gz':''))),lod2=entry.lod2?await readJson(join(base,entry.lod2)):null;
  const result=exportScene(pack,entry,lod2);await mkdir(dirname(resolve(out)),{recursive:true});await writeFile(out,JSON.stringify(result));console.log(`Exported ${id}: ${result.route.length} route points, ${result.surfaces.road.length} road polygons, ${result.buildings.official.length} LoD2 buildings and ${result.buildings.fallback.length} fallback footprints.`);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e);process.exitCode=1;});
