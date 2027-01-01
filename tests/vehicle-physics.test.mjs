import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VEHICLE as C, vehicleConfig, createVehicleState, stepLongitudinal,
  stepVehicle, vehicleBodyPose, curvatureFromPoints, curvatureSpeed
} from '../js/vehicle-physics.js';

const close=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b} (tolerance ${tol})`);
const frictionlessRolling={dragArea:0,rollingResistance:0};
function advance(s,u,seconds,environment={},config=C,dt=1/60){
  for(let i=0;i<Math.round(seconds/dt);i++)s=stepVehicle(s,u,dt,environment,config);
  return s;
}
function stopDistance(grip){
  let speed=50/3.6,d=0;
  for(let i=0;i<1000&&speed>0;i++){
    const q=stepLongitudinal(speed,{brake:1},1/120,{grip});
    speed=q.speed;d+=q.distance;
  }
  assert.equal(speed,0);
  return d;
}

test('launch, coast, stop and brake priority are stable',()=>{
  let speed=0;
  for(let i=0;i<120;i++)speed=stepLongitudinal(speed,{throttle:1},1/60).speed;
  assert.ok(speed>5 && speed<6.2,'a two-second illustrative launch in m/s');
  const coast=stepLongitudinal(speed,{},1);
  assert.ok(coast.speed<speed);
  for(let i=0;i<240;i++)speed=stepLongitudinal(speed,{throttle:1,brake:1},1/120).speed;
  assert.equal(speed,0);
  assert.equal(stepLongitudinal(0,{brake:1},1).speed,0);
});

test('friction, road grade and power limit change longitudinal forces',()=>{
  const dry=stopDistance(.8), wet=stopDistance(.45);
  assert.ok(dry>10&&dry<15,'model dry stopping distance is in illustrative range');
  assert.ok(wet>dry*1.5,'lower assumed grip gives a longer braking distance');
  const up=stepLongitudinal(10,{throttle:1},1,{grade:.1});
  const down=stepLongitudinal(10,{throttle:1},1,{grade:-.1});
  assert.ok(up.speed<down.speed);
  const city=stepLongitudinal(7,{throttle:1},.1);
  const road=stepLongitudinal(35,{throttle:1},.1);
  assert.ok(road.acceleration<city.acceleration,'power and aerodynamic drag limit high-speed acceleration');
});

test('reverse and uphill stationary brake hold',()=>{
  const reversed=advance(createVehicleState(),{throttle:1,gear:-1},1);
  assert.ok(reversed.speed<0 && reversed.x<0);
  close(reversed.y,0);
  const held=advance(createVehicleState(),{brake:1},2,{grade:.2});
  close(held.x,0); close(held.speed,0);
  const rolled=stepVehicle(createVehicleState(),{},1,{grade:.1});
  assert.ok(rolled.speed<0,'released brakes permit slope-induced rollback');
});

test('steering rate, straight-line integration and no yaw without travel',()=>{
  const start=createVehicleState({speed:1});
  const stepped=stepVehicle(start,{steer:1},.1,{},frictionlessRolling);
  close(stepped.steering,C.steerRate*.1);
  assert.ok(stepped.heading>0);
  const still=stepVehicle(createVehicleState(),{steer:1},1);
  assert.equal(still.heading,0); assert.equal(still.x,0); assert.equal(still.y,0);
  const straight=stepVehicle(createVehicleState({speed:10}),{},1,{},frictionlessRolling);
  close(straight.x,10);close(straight.y,0);
});

test('constant steering follows the analytic bicycle turning radius',()=>{
  const angle=.2,speed=2,k=Math.tan(angle)/C.wheelbase;
  const s=createVehicleState({speed,steering:angle});
  const q=stepVehicle(s,{steer:angle/C.maxSteer},1,{},frictionlessRolling);
  close(q.heading,speed*k);
  close(q.x,Math.sin(speed*k)/k);
  close(q.y,(1-Math.cos(speed*k))/k);
  close(q.curvature,k);
  const right=stepVehicle(createVehicleState({speed,steering:-angle}),{steer:-angle/C.maxSteer},1,{},frictionlessRolling);
  close(right.y,-q.y);close(right.heading,-q.heading);
});

test('combined braking and turning obey the finite grip circle',()=>{
  const s=createVehicleState({speed:20,steering:C.maxSteer});
  const q=stepVehicle(s,{steer:1,brake:.7},.1,{grip:.45},frictionlessRolling);
  assert.equal(q.gripLimited,true);
  assert.ok(q.tractionUtilization<=1);
  assert.ok(Math.hypot(q.tireAcceleration,q.lateralAcceleration)<=q.tireBudget+1e-8,'actual combined forces remain in budget');
  assert.ok(Math.abs(q.curvature)<Math.tan(C.maxSteer)/C.wheelbase);
  assert.ok(Math.abs(q.lateralAcceleration)<=.45*9.80665);
  assert.ok(q.speed<20);
  assert.ok(Number.isFinite(q.x)&&Number.isFinite(q.y)&&Number.isFinite(q.heading));
});

test('consistent integration at different render frame rates',()=>{
  const s=createVehicleState({heading:.35,speed:5});
  const u={throttle:.4,steer:.25};
  const a=advance(s,u,3,{},C,1/30);
  const b=advance(s,u,3,{},C,1/60);
  close(a.x,b.x,.002);close(a.y,b.y,.002);close(a.speed,b.speed,.002);
  close(a.heading,b.heading,.001);
});

test('world pose conversion: rear axle to car centre, compass heading',()=>{
  const s=createVehicleState({x:3,y:7,heading:Math.PI/2});
  const p=vehicleBodyPose(s);
  close(p.x,3);close(p.y,7+C.rearAxleToCenter);close(p.headingDeg,0);
  assert.equal(vehicleBodyPose({heading:0}).headingDeg,90);
  assert.equal(vehicleBodyPose({heading:Math.PI}).headingDeg,270);
});

test('curvature metrics distinguish direction, radius and straight lines',()=>{
  close(curvatureFromPoints([10,0],[0,10],[-10,0]),.1);
  close(curvatureFromPoints([-10,0],[0,10],[10,0]),-.1);
  assert.equal(curvatureFromPoints([0,0],[1,1],[2,2]),0);
  assert.equal(curvatureFromPoints([0,0],[0,0],[2,2]),0);
  close(curvatureSpeed(.1,2.5),5);
  assert.equal(curvatureSpeed(0),Infinity);
});

test('invalid input cannot silently produce NaN or unstable time steps',()=>{
  assert.throws(()=>stepLongitudinal(NaN,{},.1),TypeError);
  assert.throws(()=>stepVehicle(createVehicleState(),{},-1),RangeError);
  assert.throws(()=>stepVehicle(createVehicleState(),{},3),RangeError);
  assert.throws(()=>stepVehicle(createVehicleState(),{steer:NaN},.1),TypeError);
  assert.throws(()=>stepLongitudinal(0,{},1,{grip:0}),RangeError);
  assert.throws(()=>stepLongitudinal(0,{},1,{}, {mass:0}),RangeError);
  assert.throws(()=>vehicleConfig({wheelbase:NaN}),TypeError);
  assert.throws(()=>vehicleConfig({unknown:4}),RangeError);
  assert.ok(Number.isFinite(stepVehicle({}, {}, .1).acceleration));
});
