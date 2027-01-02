import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {routeOverlayVisible,sceneTargetVisible} from '../js/scene-visibility.js';
const renderSource=readFileSync(new URL('../js/render.js',import.meta.url),'utf8');
const chaseView=renderSource.match(/chase:\s*\{\s*pitch:\s*(\d+(?:\.\d+)?),\s*dist:\s*([\d.]+),\s*fwd:\s*(-?[\d.]+)\s*\}/);
const driverView=renderSource.match(/driver:\s*\{\s*pitch:\s*(\d+(?:\.\d+)?),\s*dist:\s*([\d.]+),\s*fwd:\s*(-?[\d.]+)\s*\}/);
test('scene target gate accounts for navigation HUD and label clearance',()=>{
 const nav={left:680,right:1100,top:18,bottom:114};
 assert.equal(sceneTargetVisible({x:930,y:130},1792,1032,[nav]),false);
 assert.equal(sceneTargetVisible({x:930,y:240},1792,1032,[nav]),true);
 assert.equal(sceneTargetVisible({x:1540,y:520},1792,1032,[nav]),false);
});
test('mobile gate rejects a label or target hidden by quiz sheet or screen edge',()=>{
 assert.equal(sceneTargetVisible({x:200,y:200},390,844),true);
 assert.equal(sceneTargetVisible({x:200,y:480},390,844),false);
 assert.equal(sceneTargetVisible({x:40,y:200},390,844),false);
});
test('Driver view hides route guidance painted over the road, while other views retain it',()=>{
 assert.equal(routeOverlayVisible('driver'),false);
 for(const camera of ['chase','drone','top','free'])assert.equal(routeOverlayVisible(camera),true);
});
test('Chase keeps its framing while moving modestly from overhead toward the road',()=>{
 assert.ok(chaseView,'Chase camera config should remain explicit');
 const [,pitch,dist,fwd]=chaseView.map(Number);
 assert.ok(90-pitch>=25&&90-pitch<=30,'camera should retain a shallow angle above the road');
 assert.equal(dist,56,'keep the tested Chase framing distance');
 assert.equal(fwd,-38,'keep the existing road look-ahead');
});
test('Driver view looks farther along the road from a lower, more realistic eye line',()=>{
 assert.ok(driverView,'Driver camera config should remain explicit');
 const [,pitch,dist,fwd]=driverView.map(Number);
 assert.ok(pitch>=78&&pitch<=84,'driver view should face forward rather than down at the car');
 assert.ok(dist>=24&&dist<=34,'driver view should show enough road for anticipation');
 assert.ok(fwd>=1,'driver camera should look ahead of the vehicle');
});
