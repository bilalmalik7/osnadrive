// Original, dependency-free vehicle dynamics reference model.
// All quantities are SI: metres, seconds, kg, radians, m/s, m/s², watts.
// World pose is the REAR AXLE midpoint; heading is mathematical (0 = +x,
// positive counter-clockwise). These are configurable training assumptions,
// not calibrated data for a particular car or a guarantee of road safety.

const G = 9.80665;
const DEG = Math.PI / 180;
const EPS = 1e-8;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const finite = (n, key) => {
  if (!Number.isFinite(n)) throw new TypeError(`${key} must be finite`);
  return n;
};
const between = (n, lo, hi, key) => {
  finite(n, key);
  if (n < lo || n > hi) throw new RangeError(`${key} must be between ${lo} and ${hi}`);
  return n;
};
const norm = r => Math.atan2(Math.sin(r), Math.cos(r));

export const DEFAULT_VEHICLE = Object.freeze({
  mass: 1450, wheelbase: 2.65, rearAxleToCenter: 1.3,
  maxSteer: 34 * DEG, steerRate: 75 * DEG,
  maxDriveForce: 4300, maxPower: 85000, powerTransitionSpeed: 3,
  maxBrakeDecel: 8, maxForwardSpeed: 45, maxReverseSpeed: 5, directionShiftSpeed:.75,
  airDensity: 1.225, dragArea: .68, rollingResistance: .012,
  grip: .8, substep: 1 / 120
});

export function vehicleConfig(overrides = {}) {
  const c = { ...DEFAULT_VEHICLE, ...overrides };
  for (const [k,v] of Object.entries(c)) {
    if (!(k in DEFAULT_VEHICLE)) throw new RangeError(`Unknown vehicle parameter: ${k}`);
    finite(v,k);
  }
  for (const k of ['mass','wheelbase','maxDriveForce','maxPower','powerTransitionSpeed',
    'maxBrakeDecel','maxForwardSpeed','maxReverseSpeed','steerRate','substep']) {
    if (c[k] <= 0) throw new RangeError(`${k} must be positive`);
  }
  between(c.maxSteer,.01,Math.PI / 2 - .01,'maxSteer');
  between(c.directionShiftSpeed,0,2,'directionShiftSpeed');
  between(c.rearAxleToCenter,0,c.wheelbase,'rearAxleToCenter');
  between(c.grip,.05,1.5,'grip');
  between(c.rollingResistance,0,.2,'rollingResistance');
  between(c.dragArea,0,10,'dragArea');
  between(c.airDensity,0,3,'airDensity');
  between(c.substep,1/1000,1/20,'substep');
  return c;
}

export function createVehicleState(pose = {}) {
  const x = finite(pose.x ?? 0,'x');
  const y = finite(pose.y ?? 0,'y');
  const heading = norm(finite(pose.heading ?? 0,'heading'));
  const speed = finite(pose.speed ?? 0,'speed');
  const steering = finite(pose.steering ?? 0,'steering');
  return {x,y,heading,speed,steering, acceleration:0, lateralAcceleration:0,
    yawRate:0, curvature:0, tireAcceleration:0, tireBudget:0, gripLimited:false,directionBlocked:false, tractionUtilization:0, distance:0};
}

function normalizeControls(controls = {}) {
  const gear = controls.gear ?? 1;
  if (![-1,0,1].includes(gear)) throw new RangeError('gear must be -1 (reverse), 0 (neutral), or 1 (drive)');
  const pedal = (n,k) => clamp(finite(Number(n ?? 0),k),0,1);
  return { gear, throttle:pedal(controls.throttle,'throttle'), brake:pedal(controls.brake,'brake'),
    steer:clamp(finite(Number(controls.steer ?? 0),'steer'),-1,1) };
}
function normalizeEnvironment(environment, c) {
  const grade = between(environment.grade ?? 0,-.5,.5,'grade'); // rise/run along vehicle heading
  const grip = between(environment.grip ?? c.grip,.05,1.5,'grip'); // configurable surface estimate
  // Optional signed path curvature (1/metre) for constrained route driving.
  // Omit it for straight travel. A path is not a measured road surface.
  const curvature = finite(environment.curvature ?? 0,'curvature');
  const a = Math.atan(grade);
  return {gravity:-G*Math.sin(a), normal:G*Math.cos(a), grip,curvature,
    tireBudget:grip*G*Math.cos(a)};
}
function dtCheck(dt) { return between(dt,0,2,'dt'); }
function normalizedStepConfig(config) { return config === DEFAULT_VEHICLE ? config : vehicleConfig(config); }

// Approximate combined-slip allocation for a training car. First constrain
// each axis independently, then share the tyre budget on its friction circle.
// This retains useful braking *and* cornering under saturation instead of
// permitting either arbitrarily large demand to consume the entire budget.
function allocateGrip(longitudinal,lateral,budget) {
  let x=clamp(longitudinal,-budget,budget), y=clamp(lateral,-budget,budget);
  const magnitude=Math.hypot(x,y);
  if(magnitude>budget){const scale=budget/magnitude;x*=scale;y*=scale;}
  return {x,y,limited:Math.abs(x-longitudinal)>EPS||Math.abs(y-lateral)>EPS};
}

// Longitudinal force balance; brake has priority if both pedals are pressed.
// The budget is tyre-road acceleration, excluding gravity, air/rolling drag.
function longitudinalSubstep(speed, u, dt, e, c, curvature=e.curvature) {
  const dir = Math.sign(speed);
  // Simplified automatic selector interlock: a requested opposite drive gear
  // above parking speed provides no motor force. Brake before changing travel
  // direction; selecting reverse at speed is not an emergency brake.
  const directionBlocked=!!u.gear&&dir===-u.gear&&Math.abs(speed)>c.directionShiftSpeed;
  // Power falls off with speed; no infinite low-speed force because motor force is capped.
  const motor = u.brake > 0 || directionBlocked ? 0 : u.gear * u.throttle *
    Math.min(c.maxDriveForce,c.maxPower / Math.max(c.powerTransitionSpeed,Math.abs(speed))) / c.mass;
  let tire = motor;
  let requested = motor;
  if (u.brake > 0) {
    const braking = u.brake*c.maxBrakeDecel;
    // At rest brakes resist slope instead of pushing backwards.
    requested = dir ? -dir*braking : clamp(-e.gravity,-braking,braking);
    tire = requested;
  }
  const lateralDemand=curvature===0?0:curvature*speed*speed;
  const allocation=allocateGrip(tire,lateralDemand,e.tireBudget);
  tire=allocation.x;
  const drag = .5*c.airDensity*c.dragArea*speed*Math.abs(speed)/c.mass;
  const beforeRolling = tire + e.gravity - drag;
  const rr = c.rollingResistance*e.normal;
  const rolling = dir ? dir*rr : clamp(beforeRolling,-rr,rr);
  let a = beforeRolling - rolling;
  let next = speed + a*dt;
  // Do not generate a sign-changing oscillation while friction or the brake
  // is bringing the vehicle to rest. A subsequent step may roll under gravity.
  let distance;
  if (dir && Math.sign(next) !== dir && a*dir < 0 && (u.brake > 0 || !motor || Math.sign(motor)===dir)) {
    const tStop = Math.min(dt,Math.abs(speed/a));
    distance = speed*tStop/2;
    next = 0;
  } else {
    // Limit powered acceleration outside the configured drive envelope but
    // don't instantaneously clamp an imported state or gravity-driven descent.
    const limit = motor > 0 ? c.maxForwardSpeed : -c.maxReverseSpeed;
    if ((motor > 0 && next > limit && speed < limit) || (motor < 0 && next < limit && speed > limit)) {
      next = limit;
    } else if ((motor > 0 && speed >= limit && next > speed) || (motor < 0 && speed <= limit && next < speed)) {
      next = speed;
    }
    distance = (speed + next)*dt/2;
  }
  if (Math.abs(next)<EPS) next=0;
  // Evaluate the final substep speed too: if acceleration raised the demand,
  // report that deficit rather than claiming the constrained path is safe.
  const maxLateral=Math.sqrt(Math.max(0,e.tireBudget*e.tireBudget-tire*tire));
  const finalDemand=curvature===0?0:curvature*Math.max(speed*speed,next*next);
  const lateralAcceleration=clamp(finalDemand,-maxLateral,maxLateral);
  const lateralLimited=Math.abs(finalDemand-lateralAcceleration)>EPS;
  return {speed:next, acceleration:dt ? (next-speed)/dt : 0, distance,
    tireAcceleration:tire, lateralAcceleration,lateralDemand:finalDemand,lateralLimited,directionBlocked,
    gripLimited:allocation.limited||lateralLimited||Math.abs(requested-tire)>EPS};
}

// Drop-in longitudinal model for the existing route-assisted driver. The
// returned speed is signed (m/s); use gear=+1 and clamp to nonnegative in a
// route-distance-only simulation. Grade=0 is an explicitly flat-road assumption.
export function stepLongitudinal(speed, controls, dt, environment = {}, config = DEFAULT_VEHICLE) {
  finite(speed,'speed'); dtCheck(dt);
  const c=normalizedStepConfig(config), u=normalizeControls(controls), e=normalizeEnvironment(environment,c);
  let v=speed, distance=0, tireAcceleration=0,lateralAcceleration=0,lateralDemand=0,
    gripLimited=false,lateralLimited=false,directionBlocked=false,tractionUtilization=0;
  if(!dt)return {speed:v,acceleration:0,distance,tireAcceleration,lateralAcceleration,lateralDemand,
    tireBudget:e.tireBudget,gripLimited,lateralLimited,directionBlocked,tractionUtilization};
  // Fixed maximum substep avoids frame-rate sensitive force updates.
  const n=Math.max(1,Math.ceil(dt/c.substep)), h=dt/n;
  for(let i=0;i<n;i++){
    const q=longitudinalSubstep(v,u,h,e,c);
    v=q.speed;distance+=q.distance;tireAcceleration=q.tireAcceleration;
    lateralAcceleration=q.lateralAcceleration;lateralDemand=q.lateralDemand;
    gripLimited ||= q.gripLimited;lateralLimited ||= q.lateralLimited;
    directionBlocked ||= q.directionBlocked;
    tractionUtilization=Math.max(tractionUtilization,Math.hypot(q.tireAcceleration,q.lateralAcceleration)/e.tireBudget);
  }
  return {speed:v,acceleration:(v-speed)/dt,distance,tireAcceleration,lateralAcceleration,lateralDemand,
    tireBudget:e.tireBudget,gripLimited,lateralLimited,directionBlocked,tractionUtilization:clamp(tractionUtilization,0,1)};
}

// Free-roam bicycle integration with bounded steering-rack rate and a
// friction-circle approximation. Longitudinal and lateral demands share the
// finite grip budget; saturation reduces actual available steering curvature.
export function stepVehicle(state, controls, dt, environment = {}, config = DEFAULT_VEHICLE) {
  dtCheck(dt);
  const c=normalizedStepConfig(config), u=normalizeControls(controls), e=normalizeEnvironment(environment,c);
  const s=createVehicleState(state);
  s.steering=clamp(s.steering,-c.maxSteer,c.maxSteer);
  if (!dt) return { ...s, distance:0 };
  const initialSpeed=s.speed;
  let gripLimited=false,directionBlocked=false, peakUtilization=0, distance=0, lateral=0, k=0, rate=0, tireAcceleration=0;
  const n=Math.max(1,Math.ceil(dt/c.substep)), h=dt/n;
  for(let i=0;i<n;i++){
    const previousSteer=s.steering;
    const target=u.steer*c.maxSteer;
    s.steering += clamp(target-s.steering,-c.steerRate*h,c.steerRate*h);
    const rawK=Math.tan((previousSteer+s.steering)/2)/c.wheelbase;
    const q=longitudinalSubstep(s.speed,u,h,e,c,rawK);
    const vAvg=q.distance/h;
    const v2=(s.speed*s.speed+q.speed*q.speed)/2; // constrain lateral acceleration throughout the step
    const latAvailable=Math.sqrt(Math.max(0,e.tireBudget*e.tireBudget-q.tireAcceleration*q.tireAcceleration));
    k=v2>EPS ? clamp(rawK,-latAvailable/v2,latAvailable/v2) : rawK;
    lateral=v2*k;tireAcceleration=q.tireAcceleration;
    gripLimited ||= q.gripLimited || Math.abs(k-rawK)>EPS;
    directionBlocked ||= q.directionBlocked;
    peakUtilization=Math.max(peakUtilization,Math.hypot(q.tireAcceleration,lateral)/e.tireBudget);
    const delta=k*q.distance;
    // Analytic constant-curvature arc per substep (stable near zero curvature).
    if(Math.abs(k)<EPS){
      s.x+=Math.cos(s.heading)*q.distance;
      s.y+=Math.sin(s.heading)*q.distance;
    }else{
      s.x+=(Math.sin(s.heading+delta)-Math.sin(s.heading))/k;
      s.y+=(Math.cos(s.heading)-Math.cos(s.heading+delta))/k;
    }
    s.heading=norm(s.heading+delta);
    s.speed=q.speed;rate=vAvg*k;distance+=Math.abs(q.distance);
  }
  return {...s,acceleration:(s.speed-initialSpeed)/dt, lateralAcceleration:lateral,
    yawRate:rate,curvature:k,tireAcceleration,tireBudget:e.tireBudget,gripLimited,directionBlocked,tractionUtilization:clamp(peakUtilization,0,1),distance};
}

// Conversion for the geographic renderer (heading in degrees clockwise from north,
// and center-of-body coordinate instead of rear axle).
export function vehicleBodyPose(state, config = DEFAULT_VEHICLE) {
  const c=normalizedStepConfig(config),s=createVehicleState(state);
  return {x:s.x+c.rearAxleToCenter*Math.cos(s.heading),
    y:s.y+c.rearAxleToCenter*Math.sin(s.heading),
    headingDeg:((90-s.heading/DEG)%360+360)%360};
}

// Signed curvature of three points (metres), + for a left bend. Collinear or
// duplicate samples return 0; callers must separately flag invalid road geometry.
export function curvatureFromPoints(a,b,c) {
  for(const [i,p] of [a,b,c].entries()){
    if(!Array.isArray(p)||p.length<2)throw new TypeError(`point ${i} must contain x,y`);
    finite(p[0],`point ${i} x`);finite(p[1],`point ${i} y`);
  }
  const abx=b[0]-a[0],aby=b[1]-a[1],acx=c[0]-a[0],acy=c[1]-a[1];
  const d=Math.hypot(abx,aby)*Math.hypot(c[0]-b[0],c[1]-b[1])*Math.hypot(acx,acy);
  return d<EPS ? 0 : 2*(abx*acy-aby*acx)/d;
}

// Maximum training speed for an assumed lateral acceleration target.
// This is a geometric comfort/grip estimate, not legal road speed guidance.
export function curvatureSpeed(curvature, lateralAcceleration = 2.5) {
  finite(curvature,'curvature');
  if(finite(lateralAcceleration,'lateralAcceleration')<=0)throw new RangeError('lateralAcceleration must be positive');
  return Math.abs(curvature)<EPS ? Infinity : Math.sqrt(lateralAcceleration/Math.abs(curvature));
}
