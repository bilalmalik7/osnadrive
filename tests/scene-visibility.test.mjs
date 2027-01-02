import test from 'node:test';
import assert from 'node:assert/strict';
import {sceneTargetVisible} from '../js/scene-visibility.js';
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
