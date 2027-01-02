import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VEHICLE as C, createVehicleState, stepLongitudinal, stepVehicle } from '../js/vehicle-physics.js';

const clean={dragArea:0,rollingResistance:0};
const close=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);

test('hard braking in a bend preserves both deceleration and steering authority',()=>{
  const start=createVehicleState({speed:18,steering:C.maxSteer});
  const q=stepVehicle(start,{brake:1,steer:1},.2,{grip:.45},clean);
  assert.ok(q.tireAcceleration< -1.5);
  assert.ok(q.lateralAcceleration>1.5);
  assert.ok(q.heading>0);
  assert.ok(q.speed<start.speed);
  assert.equal(q.gripLimited,true);
  assert.ok(Math.hypot(q.tireAcceleration,q.lateralAcceleration)<=q.tireBudget+1e-8);
});

test('route curvature reduces braking force and reports unachievable lateral demand',()=>{
  const straight=stepLongitudinal(14,{brake:1},.2,{grip:.6},clean);
  const curved=stepLongitudinal(14,{brake:1},.2,{grip:.6,curvature:.08},clean);
  assert.ok(curved.speed>straight.speed,'cornering leaves less longitudinal grip');
  assert.ok(curved.lateralDemand>curved.lateralAcceleration);
  assert.equal(curved.lateralLimited,true);
  assert.ok(Math.hypot(curved.tireAcceleration,curved.lateralAcceleration)<=curved.tireBudget+1e-8);
  assert.ok(curved.tractionUtilization<=1);
  const reverse=stepLongitudinal(14,{brake:1},.2,{grip:.6,curvature:-.08},clean);
  close(reverse.speed,curved.speed);
  close(reverse.lateralAcceleration,-curved.lateralAcceleration);
});

test('moderate cornering does not cause artificial drag or insufficient grip',()=>{
  const q=stepLongitudinal(5,{},.2,{grip:.8,curvature:.05},clean);
  close(q.speed,5);
  close(q.lateralDemand,1.25);
  close(q.lateralAcceleration,1.25);
  assert.equal(q.gripLimited,false);
  assert.equal(q.lateralLimited,false);
});

test('direction selection at road speed cannot use reverse torque as a brake',()=>{
  const q=stepLongitudinal(12,{gear:-1,throttle:1},.5,{},clean);
  assert.equal(q.directionBlocked,true);
  close(q.speed,12);
  assert.equal(q.tireAcceleration,0);
  const brake=stepLongitudinal(12,{gear:-1,throttle:1,brake:1},.5,{},clean);
  assert.ok(brake.speed<12);
  const parking=stepLongitudinal(.2,{gear:-1,throttle:1},.5,{},clean);
  assert.equal(parking.directionBlocked,false);
  assert.ok(parking.speed<0);
});

test('curvature is optional; zero-time evaluation does not apply forces',()=>{
  const normal=stepLongitudinal(12,{throttle:.6},.25);
  assert.deepEqual(normal,stepLongitudinal(12,{throttle:.6},.25,{curvature:0}));
  const paused=stepLongitudinal(12,{brake:1},0,{curvature:.1});
  assert.equal(paused.speed,12);
  assert.equal(paused.distance,0);
  assert.equal(paused.tireAcceleration,0);
  assert.equal(paused.lateralAcceleration,0);
  assert.throws(()=>stepLongitudinal(12,{},.1,{curvature:NaN}),TypeError);
});

test('finite outputs across grip, curve, grade and pedal combinations',()=>{
  for(const grip of [.12,.4,.8,1.1])for(const grade of [-.2,0,.2])for(const curvature of [-.25,0,.25]){
    for(const speed of [-4,0,10,30])for(const input of [{},{throttle:1},{brake:1},{throttle:1,brake:1}]){
      const q=stepLongitudinal(speed,input,.1,{grip,grade,curvature});
      for(const field of ['speed','distance','acceleration','tireAcceleration','lateralAcceleration','lateralDemand','tireBudget','tractionUtilization']){
        assert.ok(Number.isFinite(q[field]),`${field} non-finite`);
      }
      assert.ok(Math.hypot(q.tireAcceleration,q.lateralAcceleration)<=q.tireBudget+1e-8);
      assert.ok(q.tractionUtilization<=1);
    }
  }
});
