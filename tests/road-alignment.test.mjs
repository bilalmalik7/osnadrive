import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildModel } from '../js/analyze.js';
import { roadSurface, laneCenter, routePose, roadWidth, laneMarkingOffsets, cycleLaneLayout, hasRightCycleLane } from '../js/road.js';
import { hav, local } from '../js/geo.js';
import { World } from '../js/sim.js';
import { inputState } from '../js/practice.js';

const routeIds=['neumarkt-westerberg','westerberg-neumarkt'];
function pilot(id){
  const packed=readFileSync(new URL('../data/osnabrueck/routes/'+id+'.json.gz',import.meta.url));
  const b=JSON.parse(gunzipSync(packed));
  return buildModel(b.routing,b.osm,()=>.5);
}
// Point-in-polygon and bounding-box acceleration: only tests the generated
// asphalt geometry, not surveyed carriageway width or rendered WebGL pixels.
function asphaltContains(model){
  const polys=roadSurface(model).surface.features.map(f=>{
    const r=f.geometry.coordinates[0];
    return {r,x0:Math.min(...r.map(p=>p[0])),x1:Math.max(...r.map(p=>p[0])),
      y0:Math.min(...r.map(p=>p[1])),y1:Math.max(...r.map(p=>p[1]))};
  });
  assert.ok(polys.length>0);
  return ([y,x])=>polys.some(({r,x0,x1,y0,y1})=>{
    if(x<x0||x>x1||y<y0||y>y1)return false;
    let inside=false;
    for(let i=0,j=r.length-1;i<r.length;j=i++){
      const [xi,yi]=r[i],[xj,yj]=r[j];
      if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)inside=!inside;
    }
    return inside;
  });
}
function wheelPoints(pose){
  return [-1.4,1.4].flatMap(x=>[-.8,.8].map(y=>local(pose.p,pose.h,x,y)));
}
test('cross-section reserves painted cycle lanes outside motor lanes without inflating measured road width',()=>{
  const tags={highway:'primary',lanes:'2',oneway:'yes','cycleway:right':'lane','cycleway:right:width':'1.8'};
  const w=roadWidth(tags);
  assert.equal(w.measured,false);
  assert.ok(Math.abs(w.metres-8.6)<1e-8);
  const seg={tags,width:w.metres,lanes:2,oneway:true,fwd:true};
  const layout=cycleLaneLayout(seg),bike=layout.right;
  assert.equal(bike.width,1.8);
  assert.equal(layout.left,null);
  assert.ok(laneCenter(seg)+.91<bike.inner);
  assert.ok(laneMarkingOffsets(seg).every(x=>x>layout.motorLeft&&x<layout.motorRight));
  const narrow={...tags,width:'6.7'};
  assert.deepEqual(roadWidth(narrow),{metres:6.7,measured:true});
  assert.equal(cycleLaneLayout({...seg,tags:narrow,width:6.7}).right.width,1.8);
});
test('cross-section respects route direction and side-specific cycle tags',()=>{
  const tags={highway:'primary',lanes:'2','cycleway:both':'lane','cycleway:right':'no'};
  const s={tags,width:8.5,lanes:2,oneway:false,fwd:true};
  assert.equal(cycleLaneLayout(s).right,null);
  assert.equal(hasRightCycleLane(s),false);
  const reverse={...s,fwd:false};
  assert.equal(cycleLaneLayout(reverse).left,null);
  assert.ok(cycleLaneLayout(reverse).right);
  assert.equal(hasRightCycleLane(reverse),true);
  assert.ok(laneCenter(reverse)+.91<cycleLaneLayout(reverse).right.inner);
});
for(const id of routeIds){
  test(id+': mapped nominal wheel contact stays on generated asphalt and outside cycle reservations',()=>{
    const m=pilot(id),inside=asphaltContains(m);
    assert.ok(m.seg.every(s=>s.matched),'pilot route must have OSM way matching');
    let cyclistMetres=0;
    for(let i=0;i<m.seg.length;i++){
      const s=m.seg[i],l=cycleLaneLayout(s);
      if(!l.right)continue;
      cyclistMetres+=m.line.cum[i+1]-m.line.cum[i];
      assert.ok(laneCenter(s)+.91<=l.right.inner+.01,
        'motor footprint enters reserved cycle lane: '+s.name+' at '+m.line.cum[i].toFixed(1)+'m');
    }
    assert.ok(cyclistMetres>100,'fixture includes cycle lanes');
    for(let d=3;d<m.total-3;d+=2){
      const pose=routePose(m.line,d,laneCenter(m.segAt(d)));
      assert.ok(wheelPoints(pose).every(inside),'wheel contact outside asphalt at '+d.toFixed(1)+'m');
    }
  });
  test(id+': cruise drive arrives with finite and continuous on-road positions',()=>{
    const m=pilot(id),inside=asphaltContains(m);
    const w=new World(m,{density:0,manual:true,input:{...inputState(),cruise:true}});
    let prev=w.pose(w.ego).p,maxExtra=0,maxAt=0;
    for(let i=0;!w.done&&i<30000;i++){
      const d=w.ego.d;
      w.step(.04);
      const pose=w.pose(w.ego);
      assert.ok(pose.p.every(Number.isFinite),'pose is finite');
      const excess=hav(prev,pose.p)-(w.ego.d-d);
      if(excess>maxExtra){maxExtra=excess;maxAt=w.ego.d;}
      prev=pose.p;
      if(i%20===0)assert.ok(wheelPoints(pose).every(inside),'wheel contact outside generated asphalt at '+w.ego.d.toFixed(1)+'m');
    }
    assert.ok(w.done,'assisted journey completes');
    assert.ok(maxExtra<1.5,'vehicle lateral/turn teleport '+maxExtra.toFixed(2)+'m at '+maxAt.toFixed(1)+'m');
  });
}
