// MapLibre 3D rendering: map style, road widths to scale, route, 3D vehicles, signs, lights, camera.
import { box, local, hav, lerpAng, D2R, clamp } from './geo.js';
import { SIGNS, speedSign, TITLES } from './content.js';
import { Scene3D } from './three3d.js';
import { routeOverlayVisible, sceneTargetVisible } from './scene-visibility.js';
import { roadSurface, laneCenter, cycleLaneLayout } from './road.js';
import { cameraGeometry, unmappedBuildingFallback, lanePaintPlan, lanePaintIntervals } from './visual-geometry.js';

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const M_PER_PX0 = lat => 40075016.7 * Math.cos(lat * D2R) / 512; // metres per px at zoom 0
const metric = (m, lat = 52.27) => ['interpolate', ['exponential', 2], ['zoom'],
  10, 0.6, 15, ['*', m, 2 ** 15 / M_PER_PX0(lat)], 24, ['*', m, 2 ** 24 / M_PER_PX0(lat)]];

const fitPad = () => (innerWidth <= 900
  ? { top: 55, bottom: Math.min(115, innerHeight * .25), left: 26, right: 32 }
  : { top: 80, bottom: 120, left: 430, right: 80 });
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];

export class Renderer {
  constructor(el) {
    this.map = new maplibregl.Map({
      container: el, style: STYLE, center: [8.0472, 52.2760], zoom: 13.6, pitch: 45, bearing: -15,
      maxPitch: 85, maxZoom: 24, antialias: true, attributionControl: { compact: true },
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    this.markers = [];
    this.lightEls = [];
    this.camBrg = 0;
    this.forceSimple=false;
    this.s3d = new Scene3D(this.map);
    this.ready = new Promise(res => this.map.on('load', () => { this.setup(); res(); }));
    this.ready3d = this.ready.then(() => this.s3d.load()).then(() => {
      this.map.addLayer(this.s3d.layer());
      if (this.model) {
        this.s3d.setRoute(this.model);
        this.s3d.placeProps(this.model.line.at(this.model.total / 2).p);
        const useLod2=this.s3d.hasLod2Buildings();
        this.setScenery(useLod2?unmappedBuildingFallback(this.model.buildings,this.model.lod2Buildings):this.model.buildings||[],useLod2);
        for(const m of this.markers)m.el.style.display='none';
        // Fallback vehicle stays available until the first successful 3D frame.
      }
    }).catch(err => { console.warn('3D models unavailable, using simple shapes', err); this.s3d.ready = false; });
  }

  setup() {
    const map = this.map, style = map.getStyle();
    this.baseSymbols=style.layers.filter(l=>l.type==='symbol').map(l=>({id:l.id,visibility:l.layout?.visibility||'visible'}));
    this.lod2Credit=document.createElement('a');
    this.lod2Credit.className='lod2-attribution hidden';
    this.lod2Credit.target='_blank';
    this.lod2Credit.rel='noopener';
    this.lod2Credit.setAttribute('aria-label','LGLN LoD2 building data attribution and licence');
    map.getContainer().appendChild(this.lod2Credit);
    this.setLod2Attribution(this.model?.lod2Source);
    // Keep the basemap intact for city overview. The detailed practice
    // corridor below uses metric geographic polygons instead of pixel offsets.
    for (const l of style.layers) {
      if (l.type === 'symbol') {
        // labels and POI icons float unrealistically in the street-level views
        try { map.setPaintProperty(l.id, 'text-opacity', ['interpolate', ['linear'], ['zoom'], 17.5, 1, 18.5, 0]); } catch { /* */ }
        try { map.setPaintProperty(l.id, 'icon-opacity', ['interpolate', ['linear'], ['zoom'], 17.5, 1, 18.5, 0]); } catch { /* */ }
      }
      if (l.type === 'fill-extrusion') {
        try {
          map.setPaintProperty(l.id, 'fill-extrusion-color', ['match', ['%', ['round', ['*', ['coalesce', ['get', 'render_height'], 10], 3.7]], 6],
            0, '#d8cdbd', 1, '#c4ad95', 2, '#e4ded4', 3, '#b88a6e', 4, '#d0c4ae', '#cfc9c0']);
          map.setPaintProperty(l.id, 'fill-extrusion-vertical-gradient', true);
          map.setPaintProperty(l.id, 'fill-extrusion-opacity', 0.96);
        } catch { /* */ }
      }
    }
    if (!style.layers.some(l => l.type === 'fill-extrusion')) {
      map.addLayer({ id: 'bld3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
        paint: { 'fill-extrusion-color': '#e7e1d8', 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 0.9 } });
    }
    try {
      map.setSky({ 'sky-color': '#8bbce8', 'horizon-color': '#e8f0f7', 'fog-color': '#edf1f4', 'sky-horizon-blend': 0.6,
        'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0.6 });
    } catch { /* older engines */ }
    map.on('zoomend', () => this.declutter());
    const firstSymbol = style.layers.find(l => l.type === 'symbol')?.id;
    this.baseBuildings=map.getStyle().layers.filter(l=>l.type==='fill-extrusion').map(l=>({id:l.id,opacity:l.paint?.['fill-extrusion-opacity']??1}));
    const empty = { type: 'FeatureCollection', features: [] };
    map.addSource('practice-curbs', {type:'geojson', data:empty});
    map.addSource('practice-roads', {type:'geojson', data:empty});
    map.addSource('practice-paths', {type:'geojson',data:empty});
    // Real-coordinate ribbons at driving zoom only; curb and road are separate
    // layers so intersections join without internal outlines.
    map.addLayer({id:'practice-curbs',type:'fill',source:'practice-curbs',minzoom:16.5,
      paint:{'fill-color':'#a9a69d','fill-opacity':['interpolate',['linear'],['zoom'],16.5,0,18,1]}});
    map.addLayer({id:'practice-paths',type:'fill',source:'practice-paths',minzoom:16.5,paint:{'fill-color':['match',['get','kind'],'cycle','#a36a59','#c5c6c1'],'fill-opacity':.95}});
    map.addLayer({id:'practice-roads',type:'fill',source:'practice-roads',minzoom:16.5,
      paint:{'fill-color':'#53565a','fill-opacity':['interpolate',['linear'],['zoom'],16.5,0,18,1]}});
    map.addSource('route', { type: 'geojson', data: empty });
    map.addSource('lane', { type: 'geojson', data: empty });
    map.addSource('veh', { type: 'geojson', data: empty });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0b635c', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 3.5, 16, 5.5, 20, 6], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0.65, 18, 0] } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#30d8b5', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 16, 3.5, 20, 4.5], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0.8, 18, 0.45] } });
    map.addLayer({ id: 'lane-band', type: 'line', source: 'lane', minzoom: 16, layout: { 'line-join': 'round' },
      paint: { 'line-color': '#30d8b5', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0.24, 18, 0], 'line-width': metric(2.6), 'line-offset': metric(['get', 'off']) } });
    map.addSource('marks', { type: 'geojson', data: empty });
    map.addSource('marklines', { type: 'geojson', data: empty });
    map.addLayer({ id: 'bike-lane', type: 'line', source: 'marklines', minzoom: 15, filter: ['==', ['get', 'k'], 'bike'],
      paint: { 'line-color': ['get','c'], 'line-opacity': 0.9, 'line-width': metric(['get', 'w']), 'line-offset': metric(['get', 'off']) } });
    map.addLayer({ id: 'mark-solid', type: 'line', source: 'marklines', minzoom: 16, filter: ['==', ['get', 'k'], 'solid'],
      paint: { 'line-color': '#f4f4f0', 'line-width': metric(['get', 'w']), 'line-offset': metric(['get', 'off']) } });
    map.addLayer({ id: 'mark-dash', type: 'line', source: 'marklines', minzoom: 16, filter: ['==', ['get', 'k'], 'dash'],
      paint: { 'line-color': '#f4f4f0', 'line-width': metric(['get', 'w']), 'line-offset': metric(['get', 'off']), 'line-dasharray': [25, 50] } });
    map.addLayer({ id: 'mark-fill', type: 'fill', source: 'marks', minzoom: 16,
      paint: { 'fill-color': ['coalesce', ['get', 'c'], '#f4f4f0'], 'fill-opacity': 0.95 } });
    map.addSource('practice-buildings',{type:'geojson',data:empty});
    map.addLayer({id:'practice-buildings',type:'fill-extrusion',source:'practice-buildings',minzoom:16.5,
      paint:{'fill-extrusion-color':['get','color'],'fill-extrusion-height':['get','height'],'fill-extrusion-base':0,'fill-extrusion-opacity':1,'fill-extrusion-vertical-gradient':true}});
    map.addLayer({ id: 'veh-solid', type: 'fill-extrusion', source: 'veh', filter: ['==', ['get', 'g'], 0],
      paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-opacity': 1 } });
    map.addLayer({ id: 'veh-glass', type: 'fill-extrusion', source: 'veh', filter: ['==', ['get', 'g'], 1],
      paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-opacity': 0.45 } });
  }

  clearRoute() {
    for (const m of this.markers) m.mk.remove();
    this.markers = []; this.lightEls = [];
    const empty = { type: 'FeatureCollection', features: [] };
    for (const s of ['route', 'lane', 'veh', 'marks', 'marklines', 'practice-roads', 'practice-curbs', 'practice-paths', 'practice-buildings']) this.map.getSource(s)?.setData(empty);
    this.setScenery([],false);
    this.setLod2Attribution(null);
    if (this.s3d.ready && this.s3d.scene) this.s3d.clearProps();
  }

  setRoute(model) {
    this.clearRoute();this.clearQuizActor();
    for(const l of this.baseSymbols||[])try{this.map.setLayoutProperty(l.id,'visibility',l.visibility);}catch{}
    this.model = model;
    this.s3d.cameraPosition=null;
    this.setLod2Attribution(model.lod2Source);
    const line = model.line;
    const roads = roadSurface(model);
    this.map.getSource('practice-roads').setData(roads.surface);
    this.map.getSource('practice-curbs').setData(roads.curb);
    this.map.getSource('practice-paths').setData(roads.paths);
    this.setScenery(model.buildings||[]);
    this.map.getSource('route').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: model.coords.map(c => [c[1], c[0]]) } });
    // lane band split into one-way / two-way runs
    const feats = [];
    let start = 0;
    for (let i = 1; i <= model.seg.length; i++) {
      if (i < model.seg.length && laneCenter(model.seg[i]) === laneCenter(model.seg[start])) continue;
      const pts = model.coords.slice(start, i + 1).map(c => [c[1], c[0]]);
      if (pts.length > 1) feats.push({ type: 'Feature', properties: { off: laneCenter(model.seg[start]), two: model.seg[start].oneway ? 0 : 1 }, geometry: { type: 'LineString', coordinates: pts } });
      start = i;
    }
    this.map.getSource('lane').setData({ type: 'FeatureCollection', features: feats });
    this.setMarkings(model);

    const bb = new maplibregl.LngLatBounds();
    model.coords.forEach(c => bb.extend([c[1], c[0]]));
    this.live = false;this.lastView=null;this.egoMarker?.remove();this.egoMarker=null;
    this.map.fitBounds(bb, { padding: fitPad(), pitch: 40, duration: 500 });

    if (this.s3d.ready) {
      this.s3d.setRoute(model);
      this.s3d.placeProps(line.at(line.total / 2).p);
      const useLod2=this.s3d.hasLod2Buildings();
      this.setScenery(useLod2?unmappedBuildingFallback(model.buildings,model.lod2Buildings):model.buildings||[],useLod2);
    }
    // fallback without 3D models: HTML signs and lights beside the road (right side)
    const side = d => (model.segAt(d).width || 6) / 2 + 1.2;
    for (const h of model.hazards) {
      const at = line.at(h.stopDist), pos = local(at.p, at.brg, h.type === 'signal' ? 4 : 0, side(h.stopDist));
      let el;
      if (h.type === 'signal' || h.type === 'pedsignal') {
        el = document.createElement('div');
        el.className = 'tl';
        el.innerHTML = '<div class="tl-box"><i class="r"></i><i class="y"></i><i class="g"></i></div><div class="pole"></div>';
        this.lightEls.push({ h, el, state: '' });
      } else if (h.type === 'rail') {
        el = document.createElement('div');
        el.className = 'sign rail';
        el.innerHTML = `<div class="face">${SIGNS.rail}</div><div class="rail-lamp"></div><div class="pole"></div>`;
        this.lightEls.push({ h, el, rail: true, state: '' });
      } else {
        const svg = SIGNS[h.type];
        if (!svg) continue;
        el = document.createElement('div');
        el.className = 'sign';
        el.innerHTML = `<div class="face">${svg}</div><div class="pole"></div>`;
      }
      el.title = TITLES[h.type] || '';
      this.addMarker(el, pos, h.stopDist);
    }
    for (const s of model.limitSigns) {
      const d = Math.max(3, s.dist), at = line.at(d);
      const el = document.createElement('div');
      el.className = 'sign';
      el.innerHTML = `<div class="face">${speedSign(s.limit, s.living)}</div><div class="pole"></div>`;
      el.title = s.living ? 'Play street' : `Speed limit ${s.limit}`;
      this.addMarker(el, local(at.p, at.brg, 0, side(d) + 0.6), d);
    }
    this.declutter();
  }

  setScenery(buildings,hasLod2=false){
    this.map.getSource('practice-buildings')?.setData({type:'FeatureCollection',features:buildings});
    for(const b of this.baseBuildings||[]){
      try { this.map.setPaintProperty(b.id,'fill-extrusion-opacity',buildings.length||hasLod2?['interpolate',['linear'],['zoom'],16.3,1,16.5,0]:b.opacity); } catch{}
    }
  }
  setLod2Attribution(source){
    if(!this.lod2Credit)return;
    if(!source){
      this.lod2Credit.classList.add('hidden');
      this.lod2Credit.removeAttribute('href');
      this.lod2Credit.textContent='';
      return;
    }
    this.lod2Credit.href=source.datasetUrl;
    this.lod2Credit.textContent=source.attribution;
    this.lod2Credit.title=source.attribution;
    const year=source.attribution.match(/©(\d{4})/)?.[1];
    this.lod2Credit.dataset.compact=year?`LGLN Niedersachsen ©${year} · CC BY 4.0`:'LGLN Niedersachsen · CC BY 4.0';
    this.lod2Credit.classList.remove('hidden');
  }

  // painted road markings along the route, following German practice
  setMarkings(model) {
    const line = model.line, polys = [], lines = [];
    const two = d => !model.oneway(d);
    const halfW = d => (model.segAt(d).width || 6) / 2;
    const rect = (d, x1, x2, y1, y2, c) => {
      const at = line.at(d);
      polys.push({ type: 'Feature', properties: c ? { c } : {}, geometry: { type: 'Polygon', coordinates: [box(at.p, at.brg, x1, x2, y1, y2)] } });
    };
    for (const h of model.hazards) {
      const w = halfW(h.stopDist), layout=cycleLaneLayout(model.segAt(h.stopDist));
      const approaching=layout.slots.filter(s=>s.direction==='forward'||s.direction==='both');
      const y1=approaching.length?approaching[0].left+.15:two(h.stopDist)?layout.motorLeft+.15:layout.motorLeft+.2;
      const y2=approaching.length?approaching.at(-1).right-.15:layout.motorRight-.2;
      if (y2>y1&&(h.type === 'signal' || h.type === 'pedsignal' || h.type === 'stop')) rect(h.stopDist, -0.5, 0, y1, y2);
      if (h.type === 'give_way' && !h.inferred) for (let y = y1; y < y2 - 0.3; y += 0.75) rect(h.stopDist, -0.5, 0, y, y + 0.5);
      if (h.type === 'zebra') for (let y = -w + 0.3; y < w - 0.3; y += 1.0) rect(h.dist, -2, 2, y, y + 0.5);
      if (h.type === 'pedsignal' || (h.type === 'signal' && !h.j)) {
        for (const x of [h.stopDist + 2, h.stopDist + 6]) for (let y = -w + 0.2; y < w - 0.2; y += 1.0) rect(x, -0.25, 0.25, y, y + 0.5);
      }
    }
    // Continuous paint spans share a topology, but stop short of mapped junctions.
    let start=0, plan=model.seg.length?lanePaintPlan(model.seg[0]):[], key=JSON.stringify(plan);
    for(let i=1;i<=model.seg.length;i++){
      const next=i<model.seg.length?lanePaintPlan(model.seg[i]):null;
      const nextKey=JSON.stringify(next);
      if(nextKey===key)continue;
      for(const [a,b] of lanePaintIntervals(model,model.line.cum[start],model.line.cum[i])){
        const coords=line.slice(a,b).map(c=>[c[1],c[0]]);
        for(const props of plan)lines.push({type:'Feature',properties:props,geometry:{type:'LineString',coordinates:coords}});
      }
      start=i;plan=next;key=nextKey;
    }
    this.map.getSource('marks').setData({ type: 'FeatureCollection', features: polys });
    this.map.getSource('marklines').setData({ type: 'FeatureCollection', features: lines });
  }

  declutter() {
    if (this.live) return;
    const show = this.map.getZoom() >= 15&&(!this.s3d.ready||this.forceSimple||this.s3d.failed);
    for (const m of this.markers) { m.el.style.display = show ? '' : 'none'; m.el.style.setProperty('--s', 1); }
  }

  addMarker(el, pos, dist) {
    const mk = new maplibregl.Marker({ element: el, anchor: 'bottom', pitchAlignment: 'viewport', rotationAlignment: 'viewport' })
      .setLngLat([pos[1], pos[0]]).addTo(this.map);
    this.markers.push({ mk, el, dist, pos });
  }

  // ---------------- per frame ----------------
  frame(world, cam, dt, blinkOn, simDt = dt) {
    this.live = true;
    const map = this.map, e = world.ego;
    const feats = [];
    const ep = world.pose(e);
    const observing=this.observation?.world===world&&performance.now()<this.observation.expiresAt;
    const lookOffset=observing?Number(this.observation.angle)||0:0;
    if(observing)cam='driver';
    // Follow the car first, even if decorative 3D model code throws or loads slowly.
    if(this.lastView!==cam)for(const l of this.baseSymbols||[])try{map.setLayoutProperty(l.id,'visibility',cam==='free'?l.visibility:'none');}catch{}
    if(cam!=='free')this.camera(cam,ep.p,ep.h,dt,lookOffset);
    else this.s3d.cameraPosition=null;
    if(this.lastView!==cam){
      this.lastView=cam;
      const hideBaseExtrusions=cam==='top'||(cam==='chase'&&world.m.limited);
      // Low-detail map tiles can contain oversized extrusions that hide the road.
      for(const b of this.baseBuildings||[]) try{map.setLayoutProperty(b.id,'visibility',hideBaseExtrusions?'none':'visible');}catch{}
      try{map.setLayoutProperty('practice-buildings','visibility',cam==='top'?'none':'visible');}catch{}
      const routeVisibility=routeOverlayVisible(cam)?'visible':'none';
      for(const id of ['route-casing','route-line','lane-band'])if(map.getLayer(id))map.setLayoutProperty(id,'visibility',routeVisibility);
    }
    for(const v of world.vehicles){const ps=world.pose(v);v.rh=v.rh===undefined?ps.h:lerpAng(v.rh,ps.h,Math.min(1,dt*7));}
    const simple=this.forceSimple||!this.s3d.ready||this.s3d.failed;
    if(simple&&this.s3d.hasLod2Buildings()&&!this.hadFallback)this.setScenery(world.m.buildings||[],false);
    if(!simple){
      try{
        this.s3d.sync(world,cam,simDt,blinkOn);
        if(this.hadFallback){map.getSource('veh').setData({type:'FeatureCollection',features:[]});this.hadFallback=false;}
        this.egoMarker?.remove();this.egoMarker=null;
        for(const m of this.markers)m.el.style.display='none';
        return;
      }catch(err){
        console.warn('3D render unavailable; switching to road-focused rendering',err);
        this.forceSimple=true;try{if(map.getLayer('three-scene'))map.removeLayer('three-scene');}catch{}
        this.setScenery(world.m.buildings||[],false);
      }
    }
    this.hadFallback=true;
    if(!this.egoMarker){
      const el=document.createElement('div');el.className='ego-marker';el.textContent='▲';
      this.egoMarker=new maplibregl.Marker({element:el,rotationAlignment:'map',pitchAlignment:'viewport'}).setLngLat([ep.p[1],ep.p[0]]).addTo(map);
    }
    this.egoMarker.setLngLat([ep.p[1],ep.p[0]]).setRotation(ep.h);this.egoMarker.getElement().style.display=cam==='driver'?'none':'';
    e.rh = e.rh === undefined ? ep.h : lerpAng(e.rh, ep.h, Math.min(1, dt * 7));
    for (const v of world.vehicles) {
      const ps = world.pose(v);
      v.rh = v.rh === undefined ? ps.h : lerpAng(v.rh, ps.h, Math.min(1, dt * 7));
      if (v === e && cam === 'driver') continue;
      if(v.kind==='bus')busParts(feats,ps.p,v.rh,v,blinkOn);
      else carParts(feats, ps.p, v.rh, v, v.blink && blinkOn, v === e);
    }

    for (const a of world.agents) {
      const ps = world.agentPose(a);
      if (a.kind === 'car') carParts(feats, ps.p, ps.h, a, false, false);
      else if (a.kind === 'bike') bikeParts(feats, ps.p, ps.h, a);
      else pedParts(feats, ps.p, ps.h, a, a.delay <= 0 ? world.t : 0);
    }
    map.getSource('veh').setData({ type: 'FeatureCollection', features: feats });

    // lights
    for (const L of this.lightEls) {
      const st = L.rail ? (world.t < L.h.closedUntil ? (blinkOn ? 'on' : 'off') : 'none') : world.sig(L.h);
      if (st !== L.state) { L.el.dataset.state = st; L.state = st; }
    }
    // marker scale by distance, hide far / passed ones
    if (!this._mt || world.t - this._mt > 0.15 || this._mt>world.t) {
      this._mt = world.t;
      const close = cam === 'driver' || cam === 'chase';
      for (const m of this.markers) {
        const g = m.dist - e.d;
        const show = !close || (g > -6 && g < 260);
        m.el.style.display = show ? '' : 'none';
        if (show) {
          const dd = Math.max(4, hav(ep.p, m.pos));
          m.el.style.setProperty('--s', close ? clamp(45 / dd, 0.35, 1.5).toFixed(2) : 1);
        }
      }
    }
  }

  clearQuizActor(){
    this.quizMarker?.remove();this.quizMarker=null;
  }
  showQuizActor(world,actor,key){
    let p;
    try{
      if(actor?.lane)p=world.pose(actor)?.p;
      else if(actor?.kind)p=world.agentPose(actor)?.p;
      else if(actor?.stopDist!==undefined&&['signal','pedsignal','redsignal','signalbike'].includes(key)){
        const at=world.m.line.at(actor.stopDist);p=local(at.p,at.brg,1.5,(world.m.segAt(actor.stopDist).width||6)/2+1.2);
      }
      else if(actor?.p)p=actor.p;
      else if(actor?.stopDist!==undefined)p=world.m.line.at(actor.stopDist).p;
      // Speed-limit zone questions can refer to the current road instead of an actor.
      else if(key==='living'||key==='limit30')p=world.m.line.at(world.ego.d+8).p;
      if(!p||p.some(x=>!Number.isFinite(x)))return false;
      const screen=this.map.project([p[1],p[0]]),canvas=this.map.getCanvas();
      const w=canvas.clientWidth,h=canvas.clientHeight;
      const bounds=canvas.getBoundingClientRect();
      const obstruction=['nav','journey','dash','controls','driverControls','street','examScenario'].map(id=>document.getElementById(id)).filter(el=>el&&!el.classList.contains('hidden')&&el.getClientRects().length).map(el=>{const r=el.getBoundingClientRect();return {left:r.left-bounds.left,right:r.right-bounds.left,top:r.top-bounds.top,bottom:r.bottom-bounds.top};});
      if(!sceneTargetVisible(screen,w,h,obstruction))return false;
      if(this.s3d.hasLod2Buildings()){
        const height=actor?.kind==='ped'?1.1:actor?.kind==='bike'?0.9:actor?.kind==='bus'?2.8:actor?.stopDist!==undefined?2.2:0.9;
        if(this.s3d.isLod2BuildingOccluding(p,height)!==false)return false;
      }
      const label=actor?.child?'Simulated child':actor?.kind==='bus'?'Bus':actor?.kind==='bike'?'Cyclist':actor?.kind==='ped'?'Pedestrian':actor?.kind==='car'||actor?.lane?'Car':key==='signal'||key==='pedsignal'||key==='redsignal'?'Traffic signal':key==='zebra'?'Crossing':'Observe here';
      this.clearQuizActor();
      const el=document.createElement('div');el.className='quiz-actor';
      const badge=document.createElement('span');badge.className='quiz-actor-label';badge.textContent=label;el.append(badge);
      this.quizMarker=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([p[1],p[0]]).addTo(this.map);
      return true;
    }catch(err){console.warn('Unable to highlight scene target',err);return false;}
  }

  camera(mode, p, hdg, dt, lookOffset=0) {
    const map=this.map,H=map.getCanvas().clientHeight||800;
    const desired=(hdg+lookOffset+360)%360;
    // Observation is a brief glance, not a change to the actual car position.
    // Also reset the yaw on entering/leaving the glance so it does not trail.
    this.camBrg=this.lastCam!==mode||this.lastLookOffset!==lookOffset?desired:lerpAng(this.camBrg,desired,Math.min(1,dt*(mode==='driver'?10:7)));
    this.lastCam=mode;this.lastLookOffset=lookOffset;
    const cfg=cameraGeometry(mode,p,hdg,this.camBrg,H);
    if(!cfg)return;
    const eye=[cfg.eye[1],cfg.eye[0]];
    // Use the metric perspective construction directly. On MapLibre 5.6 the
    // camera-position solver can invalidate the projection matrix even when
    // it returns finite options. Never call it in the driving frame loop.
    this.s3d.cameraPosition=null;
    map.jumpTo({center:[cfg.target[1],cfg.target[0]],zoom:cfg.zoom,pitch:cfg.pitch,bearing:this.camBrg});
    if(Math.abs(map.getZoom()-cfg.zoom)<.05&&Math.abs(map.getPitch()-cfg.pitch)<.1)
      this.s3d.cameraPosition=maplibregl.MercatorCoordinate.fromLngLat(eye,cfg.eyeHeight);
  }

  overview() {
    if (!this.model) return;
    const bb = new maplibregl.LngLatBounds();
    this.model.coords.forEach(c => bb.extend([c[1], c[0]]));
    this.live = false;this.lastView=null;this.egoMarker?.remove();this.egoMarker=null;
    for(const b of this.baseBuildings||[])try{this.map.setLayoutProperty(b.id,'visibility','visible');}catch{}
    this.s3d.cameraPosition=null;
    if(this.s3d.lod2Root)this.s3d.lod2Root.visible=true;
    for(const l of this.baseSymbols||[])try{this.map.setLayoutProperty(l.id,'visibility',l.visibility);}catch{}
    this.map.fitBounds(bb, { padding: fitPad(), pitch: 45, duration: 1200 });
  }
}

// ---------------- 3D models from extruded boxes ----------------
function add(f, p, h, x1, x2, y1, y2, b, t, c, g = 0) {
  f.push({ type: 'Feature', properties: { b, h: t, c, g }, geometry: { type: 'Polygon', coordinates: [box(p, h, x1, x2, y1, y2)] } });
}

function carParts(f, p, h, v, blink, isEgo) {
  const L = v.len || 4.4, W = v.wid || 1.82, hl = L / 2, hw = W / 2;
  const body = v.color;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const x = sx * L * 0.31;
    add(f, p, h, x - 0.33, x + 0.33, sy > 0 ? hw - 0.26 : -hw - 0.02, sy > 0 ? hw + 0.02 : -hw + 0.26, 0, 0.62, '#151515');
  }
  add(f, p, h, -hl, hl, -hw, hw, 0.3, 0.8, body);                              // lower body
  add(f, p, h, -hl + 0.1, hl - 0.95, -hw + 0.04, hw - 0.04, 0.8, 0.98, body);    // belt line
  add(f, p, h, hl - 0.95, hl - 0.05, -hw + 0.08, hw - 0.08, 0.8, 0.9, body);     // bonnet
  add(f, p, h, -hl + 0.55, hl - 1.35, -hw + 0.13, hw - 0.13, 0.98, 1.44, '#8fb8d8', 1); // glass cabin
  if (isEgo) {
    add(f, p, h, -hl + 0.7, hl - 1.5, -hw + 0.18, hw - 0.18, 1.44, 1.5, '#2a3b4d', 1);   // panoramic roof
    add(f, p, h, -hl + 0.05, -hl + 0.6, -0.35, 0.35, 0.98, 1.02, '#ffffff');          // L-plate style stripe
  } else {
    add(f, p, h, -hl + 0.7, hl - 1.5, -hw + 0.18, hw - 0.18, 1.44, 1.5, body);
  }
  if (v.driver) {
    const y = -W * 0.22, x = 0.05;
    add(f, p, h, x - 0.38, x - 0.05, y - 0.22, y + 0.22, 0.6, 1.18, v.shirt || '#e53935');   // torso
    add(f, p, h, x - 0.3, x - 0.08, y - 0.11, y + 0.11, 1.2, 1.42, isEgo ? '#c68642' : SKIN[(v.id || 0) % SKIN.length]); // head
    add(f, p, h, x + 0.25, x + 0.33, y - 0.19, y + 0.19, 0.95, 1.12, '#1a1a1a');        // steering wheel
    add(f, p, h, x - 0.05, x + 0.27, y - 0.2, y - 0.12, 0.95, 1.03, v.shirt || '#e53935'); // arms
    add(f, p, h, x - 0.05, x + 0.27, y + 0.12, y + 0.2, 0.95, 1.03, v.shirt || '#e53935');
  }
  for (const s of [-1, 1]) {
    const y1 = s * (hw - 0.55), y2 = s * (hw - 0.12);
    add(f, p, h, hl - 0.05, hl + 0.03, Math.min(y1, y2), Math.max(y1, y2), 0.56, 0.72, '#fffbe6');             // headlights
    add(f, p, h, -hl - 0.03, -hl + 0.05, Math.min(y1, y2), Math.max(y1, y2), 0.6, 0.8, v.brake ? '#ff1a1a' : '#7a0f0f'); // tail lights
    add(f, p, h, hl - 1.5, hl - 1.32, s > 0 ? hw : -hw - 0.2, s > 0 ? hw + 0.2 : -hw, 0.95, 1.1, body);           // mirrors
  }
  if (blink) {
    const s = v.blink;
    const yA = s * (hw - 0.1), yB = s * (hw + 0.03);
    add(f, p, h, hl - 0.25, hl + 0.05, Math.min(yA, yB), Math.max(yA, yB), 0.55, 0.75, '#ffb300');
    add(f, p, h, -hl - 0.05, -hl + 0.25, Math.min(yA, yB), Math.max(yA, yB), 0.6, 0.8, '#ffb300');
    add(f, p, h, hl - 1.5, hl - 1.32, s > 0 ? hw + 0.2 : -hw - 0.24, s > 0 ? hw + 0.24 : -hw - 0.2, 0.98, 1.08, '#ffb300');
  }
}

function busParts(f,p,h,v,blink){
  const hl=(v.len||10.5)/2,hw=(v.wid||2.5)/2;
  for(const x of [-hl*.64,hl*.64])for(const side of [-1,1]){
    const y=side*hw;
    add(f,p,h,x-.42,x+.42,y-.13,y+.13,0,.84,'#202528');
  }
  add(f,p,h,-hl,hl,-hw,hw,.43,1.55,'#e4ebe8');
  add(f,p,h,-hl,hl,-hw,hw,1.03,1.32,'#187d78');
  add(f,p,h,-hl+.04,hl-.04,-hw+.02,hw-.02,1.55,2.77,'#263947',1);
  add(f,p,h,-hl+.03,hl-.03,-hw,hw,2.77,3.1,'#e4ebe8');
  for(const side of [-1,1]){
    const y=side*(hw-.2);
    add(f,p,h,-hl-.025,-hl+.03,y-.12,y+.12,.96,1.34,v.brake?'#ef3333':'#862525');
    if(blink&&(v.hazards||v.blink===side))for(const x of [-hl,hl])add(f,p,h,x-.035,x+.035,y-.1,y+.1,1.38,1.5,'#ffb300');
  }
}

function bikeParts(f, p, h, a) {
  add(f, p, h, -0.85, -0.45, -0.03, 0.03, 0, 0.68, '#111');
  add(f, p, h, 0.45, 0.85, -0.03, 0.03, 0, 0.68, '#111');
  add(f, p, h, -0.6, 0.6, -0.04, 0.04, 0.45, 0.8, '#455a64');
  add(f, p, h, -0.35, 0.05, -0.18, 0.18, 0.9, 1.5, a.color);
  add(f, p, h, -0.2, 0.05, -0.11, 0.11, 1.52, 1.76, '#f1c27d');
  add(f, p, h, -0.23, 0.08, -0.13, 0.13, 1.74, 1.82, '#ff6f00');
}

function pedParts(f, p, h, a, t) {
  const step = Math.sin(t * 7) * 0.18;
  add(f, p, h, -0.08 + step, 0.08 + step, -0.17, -0.03, 0, 0.85, '#263238');
  add(f, p, h, -0.08 - step, 0.08 - step, 0.03, 0.17, 0, 0.85, '#263238');
  add(f, p, h, -0.12, 0.12, -0.22, 0.22, 0.85, 1.45, a.color);
  add(f, p, h, -0.1, 0.1, -0.1, 0.1, 1.5, 1.74, '#e0ac69');
}
