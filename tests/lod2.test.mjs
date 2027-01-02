import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {localOriginTransform,lod2BuildingTone,mercatorCameraToLocal,segmentOccludedByTriangles,validateLod2Bundle} from '../js/lod2.js';

const source={name:'LGLN 3D-Gebäudemodell LoD2',licence:'CC BY 4.0',
 attribution:'Quelle: Auszug aus den Geodaten des Landesamtes für Geoinformation und Landesvermessung Niedersachsen, ©2027, CC BY 4.0, Daten geändert',
 datasetUrl:'https://ni-lgln-opengeodata.hub.arcgis.com/datasets/f5d8dace5aa6479f95147bee4f80a276/about',items:[{id:'LoD2_32_434_5792_1_ni',
 itemUrl:'https://lod.stac.lgln.niedersachsen.de/collections/lod2/items/LoD2_32_434_5792_1_ni',
 assetUrl:'https://lod2.s3.eu-de.cloud-object-storage.appdomain.cloud/LoD2_32_434_5792_1_ni.gml',
 sha256:'a'.repeat(64)}]};
const bundle={schema:1,city:'osnabrueck',horizontalCrs:'EPSG:4326',sourceHorizontalCrs:'EPSG:25832',
 sourceVerticalDatum:'EPSG:7837 DHHN2016 normal height',routes:['neumarkt-westerberg'],retrieved:'2027-01-02',source,
 buildings:[{id:'building-1',sourceTile:'LoD2_32_434_5792_1_ni',groundElevationM:60,surfaces:[{type:'WallSurface',
 coordinates:[[8,52,60],[8.001,52,60],[8.001,52.001,68],[8,52,60]]}]}]};

test('LGLN LoD2 bundle requires a route match, valid source attribution and 3D surfaces',()=>{
 assert.equal(validateLod2Bundle(bundle,'neumarkt-westerberg'),bundle);
 assert.throws(()=>validateLod2Bundle(bundle,'other-route'),/provenance/);
 assert.throws(()=>validateLod2Bundle({...bundle,source:{...source,licence:'unknown'}},'neumarkt-westerberg'),/provenance/);
 assert.throws(()=>validateLod2Bundle({...bundle,buildings:[{...bundle.buildings[0],surfaces:[{type:'RoofSurface',coordinates:[[8,52],[8.001,52],[8,52]]}]}]},'neumarkt-westerberg'),/surface/);
});

test('LoD2 building tone stays neutral-range and stable per mapped building',()=>{
 const first=lod2BuildingTone('building-1');
 assert.equal(first,lod2BuildingTone('building-1'));
 assert.ok(first>=.9&&first<=1);
 assert.notEqual(first,lod2BuildingTone('building-2'));
});

test('quiz sightline is blocked only when an LGLN wall or roof triangle lies before the target',()=>{
 const wall=[[[2,-1,-1],[2,1,-1],[2,0,1]]];
 assert.equal(segmentOccludedByTriangles([0,0,0],[4,0,0],wall),true);
 assert.equal(segmentOccludedByTriangles([0,0,0],[1,0,0],wall),false);
 assert.equal(segmentOccludedByTriangles([0,2,0],[4,2,0],wall),false);
});

test('real corridor building geometry blocks a sightline through its surface',()=>{
 const bundle=JSON.parse(gunzipSync(readFileSync(new URL('../data/osnabrueck/buildings/neumarkt-westerberg.json.gz',import.meta.url))));
 let tested=false;
 for(const building of bundle.buildings){
  for(const surface of building.surfaces){
   const ring=surface.coordinates;
   if(!Array.isArray(ring)||ring.length<3)continue;
   const origin=ring[0],lat0=origin[1],cos=Math.cos(lat0*Math.PI/180);
   const local=p=>[(p[0]-origin[0])*111320*cos,p[2]-building.groundElevationM,-(p[1]-origin[1])*110574];
   const points=ring.map(local);
   for(let i=1;i<points.length-1;i++){
    const [a,b,c]=[points[0],points[i],points[i+1]];
    const cross=[(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]),
     (b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]),
     (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])];
    const length=Math.hypot(...cross);
    if(length<1e-6)continue;
    const normal=cross.map(value=>value/length);
    const center=a.map((value,index)=>(value+b[index]+c[index])/3);
    const camera=center.map((value,index)=>value+normal[index]*2);
    const target=center.map((value,index)=>value-normal[index]*2);
    assert.equal(segmentOccludedByTriangles(camera,target,[[a,b,c]]),true);
    assert.equal(segmentOccludedByTriangles(camera,center.map((value,index)=>value+normal[index]),[[a,b,c]]),false);
    tested=true;
    break;
   }
   if(tested)break;
  }
  if(tested)break;
 }
 assert.equal(tested,true,'corridor bundle should contain a non-degenerate building surface');
});

test('MapLibre camera coordinates map into the same local east/up/south frame as building meshes',()=>{
 const origin={x:.5,y:.25,z:.1,s:2};
 const local=mercatorCameraToLocal({x:.506,y:.258,z:.11},origin);
 assert.ok(Math.abs(local[0]-.003)<1e-8);
 assert.ok(Math.abs(local[1]-.005)<1e-8);
 assert.ok(Math.abs(local[2]-.004)<1e-8);
 assert.equal(mercatorCameraToLocal({x:1,y:2,z:3},{...origin,s:0}),null);
});

test('static building coordinates remain fixed when the render origin follows the car',()=>{
 const anchor={x:.5,y:.25,z:0,s:2},current={x:.506,y:.258,z:0,s:4};
 const transform=localOriginTransform(anchor,current);
 assert.ok(transform);
 const point={x:.512,y:.266,height:6};
 const oldLocal=[(point.x-anchor.x)/anchor.s,point.height/anchor.s,(point.y-anchor.y)/anchor.s];
 const rebased=oldLocal.map((value,i)=>value*transform.scale+transform.position[i]);
 assert.ok(Math.abs(current.x+rebased[0]*current.s-point.x)<1e-12);
 assert.ok(Math.abs(current.y+rebased[2]*current.s-point.y)<1e-12);
 assert.ok(Math.abs(rebased[1]*current.s-point.height)<1e-12);
 assert.equal(localOriginTransform(anchor,{...current,s:0}),null);
});
