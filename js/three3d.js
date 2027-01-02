// Three.js scene rendered inside MapLibre as a custom 3D layer:
// glTF cars with wheels/brake lights/indicators, animated people, 3D signs, traffic lights, trees, shadows.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { D2R, local } from './geo.js';
import { SIGNS, speedSign } from './content.js';
import { localOriginTransform, lod2BuildingTone, mercatorCameraToLocal, segmentOccludedByTriangles } from './lod2.js';
import { vehicleVisualScale } from './visual-geometry.js';

// q = Quaternius (CC0, realistic proportions, repaintable), k = Kenney (CC0) for vans/trucks
const CARS = [
  { f: 'qcars/normal_car1', l: 4.45, wt: 6, q: true }, { f: 'qcars/normal_car2', l: 4.0, wt: 6, q: true },
  { f: 'qcars/suv', l: 4.7, wt: 5, q: true }, { f: 'qcars/sports_car', l: 4.4, wt: 1.2, q: true },
  { f: 'qcars/sports_car2', l: 4.5, wt: 1.2, q: true }, { f: 'qcars/taxi', l: 4.75, wt: 0.8, q: true, taxi: true },
  { f: 'qcars/cop', l: 4.6, wt: 0.3, q: true, keep: true },
  { f: 'cars/van', w: 2.0, h: 2.0, l: 5.0, wt: 1.0 }, { f: 'cars/delivery', w: 2.1, h: 2.5, l: 5.9, wt: 0.6 },
  { f: 'cars/truck', w: 2.3, h: 2.8, l: 7.0, wt: 0.25 },
];
// typical German car colours (silver/grey/black/white dominate)
const PAINT = [[0xb9bdc3, 5], [0x3a3d42, 4], [0x18191c, 4], [0xf1f1ee, 4], [0x5c6067, 3], [0x1f3a63, 2], [0x2d5fa8, 1.5], [0x8e1a1a, 1.5], [0x2e4a3a, 0.8], [0xa8977a, 0.6]];
const FIXED = /^(Black|Grey|Windows|Headlights|TailLights|WhiteLights|BlueLights|Material\.007)$/;const PEOPLE = 'abcdefgh'.split('');
const yaw = brg => Math.PI - brg * D2R;           // model +z (front) → map bearing
const hash = n => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };

export class Scene3D {
  constructor(map) {
    this.map = map;
    this.ready = false;
    this.cars = [];
    this.people = [];
    this.objs = new Map();
    this.props = [];
    this.signals = [];
    this.origin = null;
    this.mats = {};
    this.clock = new THREE.Clock();
    this.lod2Buildings = [];
    this.lod2Triangles = [];
    this.lod2Origin = null;
    this.cameraPosition=null;
    this.lod2WallMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, side: THREE.DoubleSide, vertexColors: true });
    this.lod2RoofMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, side: THREE.DoubleSide, vertexColors: true });
  }

  async load() {
    const loader = new GLTFLoader();
    const get = url => new Promise((res, rej) => loader.load(url, res, undefined, rej));
    const carJobs = CARS.map(async spec => {
      const g = await get(`assets/${spec.f}.glb`);
      if (spec.q) {
        pivotWheels(g.scene);
        const tpl = normalizeUniform(g.scene, spec.l);
        const b = new THREE.Box3().setFromObject(tpl), size = b.getSize(new THREE.Vector3());
        this.cars.push({ ...spec, name: spec.f, tpl, w: size.x, h: size.y, l: size.z });
      } else {
        this.cars.push({ ...spec, name: spec.f, tpl: normalize(g.scene, spec.w, spec.h, spec.l) });
      }
    });
    const pplJobs = PEOPLE.map(async c => {
      const g = await get(`assets/people/character-${c}.glb`);
      const root = g.scene;
      const box = new THREE.Box3().setFromObject(root), s = 1.72 / (box.max.y - box.min.y);
      root.scale.setScalar(s);
      root.position.y = -box.min.y * s;
      const wrap = new THREE.Group(); wrap.add(root);
      this.people.push({ name:c, tpl: wrap, clips: g.animations });
    });
    const treeJob = get('assets/tree-large.glb').then(g => {
      const box = new THREE.Box3().setFromObject(g.scene), s = 1 / (box.max.y - box.min.y);
      g.scene.scale.setScalar(s); g.scene.position.y = -box.min.y * s;
      const wrap = new THREE.Group(); wrap.add(g.scene);
      this.treeTpl = wrap;
    }).catch(() => null);
    await Promise.allSettled([...carJobs, ...pplJobs, treeJob]);
    if (!this.cars.length || !this.people.length) throw new Error('Required vehicle or pedestrian assets unavailable');
    this.cars.sort((a,b)=>CARS.findIndex(c=>c.f===a.name)-CARS.findIndex(c=>c.f===b.name));
    this.people.sort((a,b)=>a.name.localeCompare(b.name));
    this.totalWt = this.cars.reduce((a, c) => a + c.wt, 0);
    this.ready = true;
  }

  // ---------------- MapLibre custom layer ----------------
  layer() {
    const self = this;
    return {
      id: 'three-scene', type: 'custom', renderingMode: '3d',
      onAdd(map, gl) {
        self.scene = new THREE.Scene();
        self.camera = new THREE.Camera();
        const hemi = new THREE.HemisphereLight(0xdfeeff, 0x5a544b, 0.75);
        const sun = new THREE.DirectionalLight(0xfff1dc, 2.0);
        sun.position.set(-45, 90, 35);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 300 });
        sun.shadow.bias = -0.0005;
        self.scene.add(hemi, sun, sun.target);
        self.sun = sun;
        // A coplanar shadow plane conflicts with the MapLibre ground/depth buffer.
        // Grounded props and per-car contact shadows avoid z-fighting.
        self.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
        self.renderer.autoClear = false;
        self.renderer.shadowMap.enabled = true;
        self.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        self.renderer.outputColorSpace = THREE.SRGBColorSpace;
        const pmrem = new THREE.PMREMGenerator(self.renderer);
        self.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        self.scene.environmentIntensity = 0.45;
        self.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        self.renderer.toneMappingExposure = 0.95;
        self.dynRoot = new THREE.Group();
        self.propRoot = new THREE.Group();
        self.lod2Root = new THREE.Group();
        self.scene.add(self.dynRoot, self.propRoot, self.lod2Root);
      },
      render(gl, args) {
        if (!self.origin||self.failed) return;
        try {
        const m = args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args;
        const o = self.origin;
        const l = new THREE.Matrix4().makeTranslation(o.x, o.y, o.z)
          .scale(new THREE.Vector3(o.s, -o.s, o.s))
          .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
        self.camera.projectionMatrix = new THREE.Matrix4().fromArray(m).multiply(l);
        const c = self.map.getCanvas();
        self.renderer.resetState();
        self.renderer.setViewport(0, 0, c.width, c.height);
        self.renderer.render(self.scene, self.camera);
        } catch(err){self.failed=true;console.warn('3D layer failed',err);}
      },
    };
  }

  // local scene position (x east, y up, z south; metres) of [lat,lng]
  toLocal(p, y = 0, origin = this.origin) {
    const mc = maplibregl.MercatorCoordinate.fromLngLat([p[1], p[0]], 0);
    return new THREE.Vector3((mc.x - origin.x) / origin.s, y, -(origin.y - mc.y) / origin.s);
  }
  setOrigin(p) {
    const mc = maplibregl.MercatorCoordinate.fromLngLat([p[1], p[0]], 0);
    this.origin = { x: mc.x, y: mc.y, z: 0, s: mc.meterInMercatorCoordinateUnits() };
  }

  // ---------------- static props for a route ----------------
  placeProps(p) {
    if (!this.ready || !this.scene) return;
    this.setOrigin(p);
    this.rebuildLod2Buildings();
    for (const pr of this.props) { pr.obj.position.copy(this.toLocal(pr.p)); pr.obj.visible = true; }
    this.clearDynamic();
    this.map.triggerRepaint();
  }
  clearDynamic() {
    for (const o of this.objs.values()) this.dynRoot.remove(o.g);
    this.objs.clear();
  }
  clearProps() {
    for (const p of this.props) this.propRoot.remove(p.obj);
    this.props = []; this.signals = [];
    for (const o of this.objs.values()) this.dynRoot.remove(o.g);
    this.objs.clear();
    this.lod2Buildings = [];
    this.clearLod2Buildings();
  }
  clearLod2Buildings() {
    if (this.lod2Root) for (const mesh of [...this.lod2Root.children]) {
      this.lod2Root.remove(mesh);
      mesh.geometry.dispose();
    }
    this.lod2Triangles = [];
    this.lod2Origin = null;
    this.lod2Root?.position.set(0, 0, 0);
    this.lod2Root?.scale.setScalar(1);
  }
  rebuildLod2Buildings() {
    if (!this.lod2Root || !this.origin) return;
    this.clearLod2Buildings();
    this.lod2Origin = { ...this.origin };
    const vertices = { WallSurface: [], RoofSurface: [] };
    const colors = { WallSurface: [], RoofSurface: [] };
    for (const building of this.lod2Buildings) {
      const tone = lod2BuildingTone(building.id);
      for (const surface of building.surfaces) {
        const coordinates = surface.coordinates.slice(0, -1);
        if (coordinates.length < 3) continue;
        const points = coordinates.map(([lon, lat, elevation]) =>
          this.toLocal([lat, lon], elevation - building.groundElevationM));
        let normal = new THREE.Vector3();
        for (let i = 1; i < points.length - 1 && normal.lengthSq() < 1e-10; i++) {
          normal = new THREE.Vector3().crossVectors(
            points[i].clone().sub(points[0]), points[i + 1].clone().sub(points[0]));
        }
        if (normal.lengthSq() < 1e-10) continue;
        const axis = ['x', 'y', 'z'].reduce((best, key) => Math.abs(normal[key]) > Math.abs(normal[best]) ? key : best, 'x');
        const projected = points.map(p => axis === 'x' ? new THREE.Vector2(p.y, p.z)
          : axis === 'y' ? new THREE.Vector2(p.x, p.z) : new THREE.Vector2(p.x, p.y));
        const triangles = THREE.ShapeUtils.triangulateShape(projected, []);
        if (!triangles.length) continue;
        const color = new THREE.Color(surface.type === 'RoofSurface' ? 0x89847c : 0xa99f92).multiplyScalar(tone);
        for (const triangle of triangles) {
          const [a, b, c] = triangle.map(i => points[i]);
          vertices[surface.type].push(...a.toArray(), ...b.toArray(), ...c.toArray());
          for (let i = 0; i < 3; i++) colors[surface.type].push(color.r, color.g, color.b);
          this.lod2Triangles.push([a.toArray(), b.toArray(), c.toArray()]);
        }
      }
    }
    for (const kind of ['WallSurface', 'RoofSurface']) {
      if (!vertices[kind].length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices[kind], 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors[kind], 3));
      geometry.computeVertexNormals();
      const material = kind === 'RoofSurface' ? this.lod2RoofMaterial : this.lod2WallMaterial;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.lod2Root.add(mesh);
    }
  }
  hasLod2Buildings() {
    return this.lod2Triangles.length > 0;
  }
  isLod2BuildingOccluding(point, height = 1) {
    if (!this.hasLod2Buildings() || !this.lod2Root?.visible) return false;
    try {
      const position=this.cameraPosition; // from the public MapLibre camera solver
      const origin = mercatorCameraToLocal(position,this.lod2Origin);
      if (!origin) return null;
      const target = this.toLocal(point, height, this.lod2Origin).toArray();
      return segmentOccludedByTriangles(origin, target, this.lod2Triangles);
    } catch (err) {
      console.warn('Unable to verify quiz-target visibility against LGLN buildings', err);
      return null;
    }
  }

  setRoute(model) {
    if (!this.ready || !this.scene) return;
    this.clearProps();
    this.lod2Buildings = model.lod2Buildings || [];
    const line = model.line;
    const side = d => (model.segAt(d).width || 6) / 2 + 1.2;
    const add = (obj, p, brg) => { obj.rotation.y = yaw(brg); this.propRoot.add(obj); this.props.push({ obj, p }); return obj; };
    for (const h of model.hazards) {
      const at = line.at(h.stopDist), brg = at.brg;
      const right = d => local(line.at(d).p, brg, 0, side(d));
      if (h.type === 'signal' || h.type === 'pedsignal') {
        const tl = trafficLight(this.mats, h.type === 'signal' && !model.oneway(h.stopDist) ? side(h.stopDist) - 1.7 : 0);
        add(tl.g, local(at.p, brg, 1.5, side(h.stopDist)), brg + 180);
        this.signals.push({ h, lamps: tl.lamps });
      } else if (h.type === 'rail') {
        const s = signPost(SIGNS.rail, 1.0, 1.0, 1.6);
        const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.13, 20), new THREE.MeshBasicMaterial({ color: 0x3a0a0a }));
        lamp.position.set(0, 1.15, 0.05);
        s.add(lamp);
        add(s, right(h.stopDist), brg + 180);
        this.signals.push({ h, rail: lamp });
      } else if (['stop', 'give_way', 'zebra', 'roundabout'].includes(h.type) && !h.inferred) {
        const size = { stop: 0.75, give_way: 0.9, zebra: 0.62, roundabout: 0.62 }[h.type];
        add(signPost(SIGNS[h.type], size, h.type === 'give_way' ? size * 0.9 : size), right(h.type === 'zebra' ? h.dist - 1 : h.stopDist + 0.5), brg + 180);
      } else if (h.type === 'camera') {
        add(speedCam(), local(at.p, brg, 0, side(h.stopDist) + 0.5), brg + 180);
      } else if (h.type === 'bus') {
        add(signPost(SIGNS.bus, 0.45, 0.45, 2.2), right(h.dist + 5), brg + 180);
      }
    }
    for (const s of model.limitSigns) {
      const d = Math.max(4, s.dist), at = line.at(d);
      const svg = s.living ? speedSign(0, true) : s.zone ? zoneSign(s.limit) : speedSign(s.limit);
      const w = s.zone ? 0.84 : s.living ? 0.9 : 0.6, hgt = s.zone ? 1.0 : s.living ? 0.75 : 0.6;
      add(signPost(svg, w, hgt), local(at.p, at.brg, 0, side(d) + 0.4), at.brg + 180);
    }
    for (const s of model.childWarningSigns || []) {
      if(!s.mapped||s.code!=='DE:136')continue;
      const at=line.at(s.dist),raw=Number(s.tags.direction);
      const facing=Number.isFinite(raw)?raw:at.brg+180;
      add(signPost(SIGNS.childrenWarning,0.82,0.82),s.p,facing);
    }
    for (const s of model.prioritySigns) {
      const at = line.at(s.dist);
      add(signPost(SIGNS.priority, 0.6, 0.6), local(at.p, at.brg, 0, side(s.dist)), at.brg + 180);
    }
    for (const c of model.parked) {
      const at = line.at(c.d);
      const car = this.makeCar(Math.floor(hash(c.d * 7.3 + c.side) * 1e6), false, { parked: true });
      car.g.traverse(o => { if (o.isMesh && o.name!=='contact-shadow') o.castShadow = true; });
      add(car.g, local(at.p, at.brg, 0, c.lat), c.perp ? at.brg + 90 : c.side > 0 || model.oneway(c.d) ? at.brg : at.brg + 180);
    }
    if (this.treeTpl) {
      model.trees.slice(0, 450).forEach((p, i) => {
        const t = this.treeTpl.clone();
        t.scale.setScalar(4.5 + hash(i) * 3.5);
        t.traverse(o => { if (o.isMesh) o.castShadow = true; });
        add(t, p, hash(i + 3) * 360);
      });
    }
  }

  // ---------------- vehicles & people ----------------
  pickCar(seed,dimensions) {
    // Do not depict an ordinary 4.4m collision footprint with a seven-metre truck.
    const matching=this.cars.filter(c=>!dimensions||!Number.isFinite(dimensions.len)||Math.abs(c.l-dimensions.len)<=dimensions.len*.19);
    const candidates=matching.length?matching:this.cars;
    let r=hash(seed+1)*candidates.reduce((a,c)=>a+c.wt,0);
    for(const c of candidates){ r-=c.wt;if(r<=0)return c; }
    return candidates[0];
  }
  contactShadow(w,l){
    if(!this.mats.contactShadow){
      const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
      const ctx=canvas.getContext('2d');
      const alpha=ctx.createRadialGradient(32,32,8,32,32,32);
      alpha.addColorStop(0,'rgba(12,15,17,0.42)');alpha.addColorStop(.58,'rgba(12,15,17,0.21)');alpha.addColorStop(1,'rgba(12,15,17,0)');
      ctx.fillStyle=alpha;ctx.fillRect(0,0,64,64);
      const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
      this.mats.contactShadow=new THREE.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1});
    }
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w*1.14,l*1.02),this.mats.contactShadow);
    mesh.name='contact-shadow';mesh.rotation.x=-Math.PI/2;mesh.position.y=.018;return mesh;
  }
  makeCar(seed, isEgo = false, opts = {}) {
    const c=isEgo?this.cars.find(x=>x.name==='qcars/normal_car1')||this.cars[0]:this.pickCar(seed,opts.dimensions);
    const g = new THREE.Group();
    const body = c.tpl.clone(true);
    g.add(body);
    g.add(this.contactShadow(c.w,c.l));
    g.updateMatrixWorld(true);
    const wheels = [], fronts = [];
    const paint = isEgo ? 0xf4f4f2 : c.taxi ? 0xeae3c8 : pickPaint(seed);
    const tail = [];
    body.traverse(o => {
      if (o.userData.pivot) {
        wheels.push(o); if (/front|Front/.test(o.name)) fronts.push(o); o.rotation.order = 'YXZ';
        const size=new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
        o.userData.radius=Math.max(.15,Math.min(.6,size.y*.5));
      }
      if (!o.isMesh) return;
      o.castShadow = true;
      if (!c.q) return;
      const swap = m => {
        if (m.name === 'Windows') return this.glass();
        if (m.name === 'TailLights') { const t = m.clone(); tail.push(t); return t; }
        if (!FIXED.test(m.name) && !c.keep) return this.paint(paint);
        return m;
      };
      o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
    });
    const mat = col => new THREE.MeshBasicMaterial({ color: col });
    const brake = [], blinkL = [], blinkR = [];
    if (!c.q) for (const s of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.04), mat(0x4a0606));
      b.position.set(s * (c.w / 2 - 0.28), c.h * 0.55, -c.l / 2 - 0.02);
      g.add(b); brake.push(b);
    }
    for (const s of [-1, 1]) for (const z of [c.l / 2 - 0.05, -c.l / 2 + 0.05]) {
      const ind = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 0.18), mat(0xffb300));
      ind.position.set(s * (c.w / 2 - (c.q ? 0.16 : 0.02)), c.h * (z > 0 ? 0.48 : 0.56), z);
      ind.visible = false;
      g.add(ind);
      (s > 0 ? blinkL : blinkR).push(ind); // model +x = left side of the car
    }
    if (isEgo) g.add(fahrschule(c));
    let driver = null;
    if (c.q && !opts.parked && this.people.length) {
      driver = this.makePerson(seed + 11, 'drive');
      driver.g.scale.setScalar(0.62 * c.l / 4.4);
      driver.g.position.set(0.3 * c.w / 1.8, 0.12 * c.h, 0.05 * c.l / 4.4);
      g.add(driver.g);
    }
    return { g, wheels, fronts, brake, tail, blinkL, blinkR, c, spin: 0, driver };
  }
  makeBus() {
    const g=new THREE.Group(),body=new THREE.MeshStandardMaterial({color:0xe4ebe8,roughness:.72}),stripe=new THREE.MeshStandardMaterial({color:0x187d78,roughness:.55}),
      glass=new THREE.MeshStandardMaterial({color:0x253947,metalness:.25,roughness:.22}),rubber=new THREE.MeshStandardMaterial({color:0x202428,roughness:.9}),
      lamp=new THREE.MeshStandardMaterial({color:0xffa51e,emissive:0x8a3d00}),red=new THREE.MeshStandardMaterial({color:0xd32323,emissive:0x5a0000});
    const wheels=[];g.add(this.contactShadow(2.5,10.4));
    const addBox=(w,h,l,x,y,z,material)=>{
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,l),material);
      mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;g.add(mesh);return mesh;
    };
    addBox(2.5,2.55,10.4,0,1.75,0,body);
    addBox(2.46,.32,10.25,0,1.15,0,stripe);
    addBox(2.42,.14,10.1,0,3.06,0,body);
    addBox(1.95,.76,.045,0,2.28,5.225,glass);
    addBox(1.8,.65,.045,0,2.25,-5.225,glass);
    for(const side of [-1,1]){
      for(const z of [-3.65,-2.35,-1.05,.25,1.55,2.85,3.95])addBox(.045,.76,1.05,side*1.265,2.35,z,glass);
      addBox(.05,1.42,.045,side*1.27,2.2,-4.45,stripe);
      for(const z of [-3.35,3.35]){
        const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.42,.42,.18,14),rubber);
        const pivot=new THREE.Group();pivot.position.set(side*1.18,.42,z);pivot.userData.radius=.42;
        wheel.rotation.z=Math.PI/2;wheel.castShadow=true;pivot.add(wheel);g.add(pivot);wheels.push(pivot);
      }
    }
    addBox(2.35,.2,.16,0,.62,5.22,stripe);addBox(2.35,.2,.16,0,.62,-5.22,stripe);
    const blinkL=[],blinkR=[];
    for(const side of [-1,1]){
      for(const z of [-5.27,5.27]){
        const indicator=new THREE.Mesh(new THREE.BoxGeometry(.14,.11,.04),lamp);
        indicator.position.set(side*1.02,1.38,z);g.add(indicator);
        (side>0?blinkL:blinkR).push(indicator);
      }
      const tail=new THREE.Mesh(new THREE.BoxGeometry(.14,.28,.05),red);
      tail.position.set(side*1.08,1.27,-5.27);g.add(tail);
    }
    return {g,wheels,fronts:[],brake:[],tail:[],blinkL,blinkR,spin:0,driver:null,c:{w:2.5,l:10.4,h:3.13}};
  }
  paint(hex) {
    const k = 'p' + hex;
    return this.mats[k] || (this.mats[k] = new THREE.MeshStandardMaterial({ color: hex, metalness: 0.55, roughness: 0.32 }));
  }
  glass() {
    return this.mats.glass || (this.mats.glass = new THREE.MeshStandardMaterial({ color: 0x1b2630, metalness: 0.9, roughness: 0.06, transparent: true, opacity: 0.42 }));
  }
  makePerson(seed, anim) {
    const p = this.people[Math.floor(hash(seed) * this.people.length)];
    const g = SkeletonUtils.clone(p.tpl);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    const mixer = new THREE.AnimationMixer(g);
    const actions = {};
    for (const n of ['walk', 'idle', 'drive', 'sit']) { const clip = p.clips.find(c => c.name === n); if (clip) actions[n] = mixer.clipAction(clip); }
    const a = actions[anim] || actions.idle;
    if (a) a.play();
    return { g, mixer, actions, cur: anim };
  }
  makeBike(seed) {
    const g=new THREE.Group(),radius=.33;
    const dark=new THREE.MeshStandardMaterial({color:0x232527,roughness:.8});
    const steel=new THREE.MeshStandardMaterial({color:0xaeb5b6,roughness:.38,metalness:.65});
    const frameM=new THREE.MeshStandardMaterial({color:[0xb62828,0x245a91,0x2e6a46,0x31373c][Math.floor(hash(seed)*4)],metalness:.45,roughness:.35});
    const front=.57,rear=-.57,axleY=.365;
    const seat=[0,1.02,-.26],crank=[0,.43,-.04],head=[0,.95,.4],headBottom=[0,.73,.43];
    const tube=(a,b,r,material)=>{
      const from=new THREE.Vector3(...a),to=new THREE.Vector3(...b),dir=to.clone().sub(from);
      if(dir.lengthSq()<1e-8)return;
      const m=new THREE.Mesh(new THREE.CylinderGeometry(r,r,dir.length(),8),material);
      m.position.copy(from.clone().add(to).multiplyScalar(.5));
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),dir.normalize());m.castShadow=true;g.add(m);return m;
    };
    const wheels=[];
    for(const z of [rear,front]){
      const pivot=new THREE.Group();pivot.position.set(0,axleY,z);g.add(pivot);wheels.push(pivot);
      // Fixed wheel geometry inside an x-axle pivot; no tumble/camber as it spins.
      const tyre=new THREE.Mesh(new THREE.TorusGeometry(radius,.035,8,32),dark);
      tyre.rotation.y=Math.PI/2;tyre.castShadow=true;pivot.add(tyre);
      const rim=new THREE.Mesh(new THREE.TorusGeometry(radius-.045,.012,6,32),steel);
      rim.rotation.y=Math.PI/2;pivot.add(rim);
      for(let i=0;i<8;i++){
        const spoke=new THREE.Mesh(new THREE.CylinderGeometry(.006,.006,radius-.05,4),steel);
        const angle=i*Math.PI/4;
        spoke.rotation.x=angle;spoke.position.set(0,Math.cos(angle)*(radius-.05)/2,Math.sin(angle)*(radius-.05)/2);
        pivot.add(spoke);
      }
    }
    for(const [a,b] of [[seat,crank],[seat,head],[head,headBottom],[headBottom,crank],[crank,[0,axleY,rear]],[seat,[0,axleY,rear]],[headBottom,[0,axleY,front]]])tube(a,b,.026,frameM);
    tube(head,[0,1.09,.39],.022,steel);
    tube([-.29,1.09,.39],[.29,1.09,.39],.023,dark);
    const saddle=new THREE.Mesh(new THREE.BoxGeometry(.14,.055,.28),dark);saddle.position.set(0,1.04,-.26);g.add(saddle);
    for(const x of [-.135,.135]){
      const pedal=new THREE.Mesh(new THREE.BoxGeometry(.15,.035,.075),dark);pedal.position.set(x,.43,-.04);g.add(pedal);
    }
    const reflector=new THREE.Mesh(new THREE.BoxGeometry(.09,.065,.028),new THREE.MeshBasicMaterial({color:0xd32929}));
    reflector.position.set(0,.84,rear+.14);g.add(reflector);
    g.add(this.contactShadow(.55,1.65));
    const rider=this.makePerson(seed+5,'drive');
    rider.g.scale.setScalar(.91);rider.g.position.set(0,.26,-.12);g.add(rider.g);
    return {g,mixer:rider.mixer,rider,wheels,radius,spin:0};
  }

  // ---------------- per frame ----------------
  sync(world, cam, dt, blinkOn) {
    if (!this.ready || !this.scene) return;
    // Driver view gets the real municipal geometry too; only hide height in top view.
    this.lod2Root.visible=cam!=='top';
    const e = world.ego, ep = world.pose(e);
    this.setOrigin(ep.p);
    // Building vertices keep their route anchor while the render origin follows the car.
    const lod2Transform = localOriginTransform(this.lod2Origin, this.origin);
    if (lod2Transform) {
      this.lod2Root.position.set(...lod2Transform.position);
      this.lod2Root.scale.setScalar(lod2Transform.scale);
    }
    const R = cam === 'drone' || cam === 'top' || cam === 'free' ? 450 : 220;
    for (const pr of this.props) { const v = this.toLocal(pr.p); pr.obj.position.copy(v); pr.obj.visible = v.x * v.x + v.z * v.z < R * R; }
    this.sun.position.set(-45, 90, 35);
    this.sun.target.position.set(0, 0, 0);

    const seen = new Set();
    const place = (key, make, p, h, fn, dimensions) => {
      let o = this.objs.get(key);
      if (!o) { o = make(); this.objs.set(key, o); this.dynRoot.add(o.g); }
      seen.add(key);
      o.g.position.copy(this.toLocal(p,.005));
      o.g.rotation.y=yaw(h);
      if(o.c)o.g.scale.set(...vehicleVisualScale(o.c,dimensions));
      else o.g.scale.setScalar(typeof dimensions==='number'?dimensions:1);
      if (fn) fn(o);
      return o;
    };
    for (const v of world.vehicles) {
      const ps = world.pose(v), isEgo = v === e;
      const o = place('v' + v.id, () => v.kind==='bus'?this.makeBus():this.makeCar(v.id*13.1,isEgo,{dimensions:v}), ps.p, ps.h, o => this.animCar(o,v,dt,blinkOn),v);
      o.g.visible = !(isEgo && cam === 'driver');
    }
    for (const a of world.agents) {
      const ps = world.agentPose(a);
      if (a.kind === 'car') place('a' + a.id, () => this.makeCar(a.id*7.7,false,{dimensions:a}), ps.p, ps.h, o => this.animCar(o,{...a,v:a.motionV??a.v,brake:(a.motionV??a.v)<.1,rh:ps.h},dt,false),a);
      else if (a.kind === 'bike') place('a' + a.id, () => this.makeBike(a.id), ps.p, ps.h, o => { const travel=(a.motionV??0)*dt; o.mixer.update(travel>0?dt:0); spinBike(o,travel); });
      else place('a' + a.id, () => this.makePerson(a.id, 'idle'), ps.p, ps.h, o => {
        const want = a.delay > 0 ? 'idle' : 'walk';
        if (want !== o.cur && o.actions[want]) { o.actions[o.cur]?.fadeOut(0.3); o.actions[want].reset().fadeIn(0.3).play(); o.cur = want; }
        o.mixer.update(dt);
      },a.child?0.78:1);
    }
    for (const [k, o] of this.objs) if (!seen.has(k)) { this.dynRoot.remove(o.g); this.objs.delete(k); }

    for (const s of this.signals) {
      if (s.rail) { s.rail.material.color.setHex(world.t < s.h.closedUntil && blinkOn ? 0xff2020 : 0x3a0a0a); continue; }
      const st = world.sig(s.h);
      if (st === s.state) continue;
      s.state = st;
      for (const L of s.lamps) L.set(st);
    }
  }

  animCar(o, v, dt, blinkOn) {
    const travel=(v.v||0)*dt;
    const steer = o.prevH === undefined ? 0 : THREE.MathUtils.clamp(((((v.rh ?? 0) - o.prevH + 540) % 360) - 180) / Math.max(dt, 1e-3) * 0.02, -0.5, 0.5);
    o.prevH = v.rh;
    for(const w of o.wheels){const r=(w.userData.radius||.33)*o.g.scale.y;w.rotation.x=(w.rotation.x+travel/r)%(2*Math.PI);}
    for (const w of o.fronts) w.rotation.y = -steer;
    const braking = v.brake;
    for (const b of o.brake) b.material.color.setHex(braking ? 0xff1a1a : 0x4a0606);
    for (const t of o.tail) { t.emissive.setHex(braking ? 0xff1a1a : 0x330000); t.emissiveIntensity = braking ? 2.5 : 1; }
    if (o.driver) o.driver.mixer.update(dt);
    const onL = blinkOn && (v.hazards||v.blink < 0), onR = blinkOn && (v.hazards||v.blink > 0);
    for (const b of o.blinkL) b.visible = onL;
    for (const b of o.blinkR) b.visible = onR;
  }
}

// ---------------- builders ----------------
function pickPaint(seed) {
  const tot = PAINT.reduce((a, p) => a + p[1], 0);
  let r = hash(seed * 3.1 + 7) * tot;
  for (const [c, w] of PAINT) { r -= w; if (r <= 0) return c; }
  return PAINT[0][0];
}

// put each wheel under a pivot at its own centre so it can spin and steer
function pivotWheels(scene) {
  scene.updateMatrixWorld(true);
  const list = [];
  scene.traverse(o => { if (/Wheel/.test(o.name) && o.parent === scene) list.push(o); });
  for (const w of list) {
    const ctr = new THREE.Box3().setFromObject(w).getCenter(new THREE.Vector3());
    const pivot = new THREE.Group();
    pivot.name = 'pivot-' + w.name; pivot.userData.pivot = true;
    pivot.position.copy(ctr);
    scene.add(pivot);
    scene.updateMatrixWorld(true);
    pivot.attach(w);
  }
}

function normalizeUniform(scene, len) {
  const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const s = len / size.z;
  const wrap = new THREE.Group();
  const centered = new THREE.Group(); centered.position.set(-ctr.x, -box.min.y, -ctr.z); centered.add(scene);
  wrap.add(centered); wrap.scale.setScalar(s);
  return wrap;
}

function normalize(scene, w, h, l) {
  const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const sx = w / size.x, sy = h / size.y, sz = l / size.z;
  const wrap = new THREE.Group();
  const centered = new THREE.Group(); centered.position.set(-ctr.x, -box.min.y, -ctr.z); centered.add(scene);
  wrap.add(centered); wrap.scale.set(sx, sy, sz);
  return wrap;
}

function spinBike(o,ds){o.spin=(o.spin+ds/o.radius)%(2*Math.PI);for(const wheel of o.wheels)wheel.rotation.x=o.spin;}

const texCache = new Map();
function svgTexture(svg) {
  if (texCache.has(svg)) return texCache.get(svg);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const img = new Image();
  img.onload = () => { const ctx = c.getContext('2d'); ctx.clearRect(0, 0, 256, 256); ctx.drawImage(img, 0, 0, 256, 256); tex.needsUpdate = true; };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none" '));
  texCache.set(svg, tex);
  return tex;
}

const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.35 });
const signBack = new THREE.MeshStandardMaterial({ color: 0x8c9196, metalness: 0.6, roughness: 0.5 });

function signPost(svg, w, h, bottom = 2.0) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, bottom + h), metal);
  pole.position.y = (bottom + h) / 2;
  pole.castShadow = true;
  g.add(pole);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: svgTexture(svg), transparent: true, alphaTest: 0.4, roughness: 0.55, emissive: 0x222222 }));
  face.position.set(0, bottom + h / 2, 0.045);
  face.castShadow = true;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.96, h * 0.96), signBack);
  back.position.set(0, bottom + h / 2, 0.035);
  back.rotation.y = Math.PI;
  g.add(face, back);
  return g;
}

function zoneSign(v) {
  return `<svg viewBox="0 0 120 140"><rect x="3" y="3" width="114" height="134" rx="8" fill="#fff" stroke="#222" stroke-width="3"/><text x="60" y="34" font-size="26" font-weight="900" text-anchor="middle" font-family="Arial">ZONE</text><circle cx="60" cy="88" r="40" fill="#fff" stroke="#c1121f" stroke-width="9"/><text x="60" y="104" font-size="42" font-weight="900" text-anchor="middle" font-family="Arial">${v}</text></svg>`;
}

function trafficLight(mats, armLen) {
  const g = new THREE.Group();
  const black = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6 });
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 });
  const lamps = [];
  const head = (x, y) => {
    const hg = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.22, 0.02), white); frame.position.z = -0.12;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.16, 0.03), black); plate.position.z = -0.1;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.98, 0.22), black);
    box.castShadow = true;
    hg.add(frame, plate, box);
    const cols = [[0xff2d2d, 0x3a0c0c], [0xffc400, 0x3a2e06], [0x22e06b, 0x0a2e17]];
    const bulbs = cols.map(([on, off], i) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), new THREE.MeshBasicMaterial({ color: off }));
      m.position.set(0, 0.3 - i * 0.3, 0.112);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.16), black);
      visor.position.set(0, 0.43 - i * 0.3, 0.19);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: on, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
      glow.scale.setScalar(0.75);
      glow.position.set(0, 0.3 - i * 0.3, 0.16);
      glow.visible = false;
      hg.add(m, visor, glow);
      return { m, glow, on, off };
    });
    hg.position.set(x, y, 0);
    g.add(hg);
    lamps.push({
      set(st) {
        const lit = st === 'red' ? [1, 0, 0] : st === 'redyellow' ? [1, 1, 0] : st === 'yellow' ? [0, 1, 0] : [0, 0, 1];
        bulbs.forEach((b, i) => { b.m.material.color.setHex(lit[i] ? b.on : b.off); b.glow.visible = !!lit[i]; });
      },
    });
  };
  const poleH = armLen ? 5.6 : 3.4;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, poleH), metal);
  pole.position.y = poleH / 2; pole.castShadow = true;
  g.add(pole);
  head(0, 2.35);
  if (armLen) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, armLen + 0.3), metal);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(-armLen / 2, poleH - 0.15, 0);
    arm.castShadow = true;
    g.add(arm);
    head(-armLen, poleH - 0.85);
  }
  return { g, lamps };
}

let _glow;
function glowTex() {
  if (_glow) return _glow;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  _glow = new THREE.CanvasTexture(c);
  return _glow;
}

function speedCam() {
  const g = new THREE.Group();
  const col = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.9, 0.42), new THREE.MeshStandardMaterial({ color: 0xdadada, roughness: 0.4, metalness: 0.3 }));
  col.position.y = 1.45; col.castShadow = true;
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.44), new THREE.MeshStandardMaterial({ color: 0x222222 }));
  band.position.y = 2.2;
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.1, 16), new THREE.MeshBasicMaterial({ color: 0x552222 }));
  lens.position.set(0, 2.2, 0.225);
  g.add(col, band, lens);
  return g;
}

function fahrschule(c) {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
  const x = cv.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 512, 128);
  x.strokeStyle = '#1d4ed8'; x.lineWidth = 14; x.strokeRect(7, 7, 498, 114);
  x.fillStyle = '#1d4ed8'; x.font = '900 70px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('FAHRSCHULE', 256, 68);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
  const side = new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.5 });
  // box across the roof, readable from the front (+z) and the back (-z)
  const sign = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.22), [side, side, side, side, m, m]);
  sign.position.set(0, c.h + 0.14, -0.2);
  sign.castShadow = true;
  return sign;
}