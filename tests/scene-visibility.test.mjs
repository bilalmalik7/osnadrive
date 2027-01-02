import test from 'node:test';
import assert from 'node:assert/strict';
import {routeOverlayVisible,sceneTargetVisible} from '../js/scene-visibility.js';
import {cameraGeometry} from '../js/visual-geometry.js';
import {hav,bearing} from '../js/geo.js';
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
test('Chase framing is behind and above the car, with target on the travel axis ahead',()=>{
 const car=[52.27,8.04],camera=cameraGeometry('chase',car,0,0,800);
 assert.ok(camera.pitch>=60&&camera.pitch<80);
 assert.ok(camera.eyeHeight>=10&&camera.eyeHeight<20);
 assert.ok(camera.eye[0]<car[0]&&camera.target[0]>car[0]);
 assert.ok(hav(car,camera.eye)>25&&hav(car,camera.eye)<35);
});
test('Driver view has an approximate car-height eye and points forward',()=>{
 const car=[52.27,8.04],camera=cameraGeometry('driver',car,0,0,800);
 assert.ok(camera.pitch>=80&&camera.pitch<=85);
 assert.ok(camera.eyeHeight>=1.3&&camera.eyeHeight<=1.8);
 assert.ok(camera.eye[0]>car[0]&&camera.eye[1]<car[1]);
 assert.ok(hav(camera.eye,camera.target)>16&&hav(camera.eye,camera.target)<19);
 assert.ok(Math.abs(bearing(camera.eye,camera.target))<.01);
});
