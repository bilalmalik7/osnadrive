// App wiring: planner UI, lesson loop, HUD, thoughts, quiz, voice.
import { fetchRoute, fetchOsm, searchPlace, reverseName } from './data.js';
import { buildModel } from './analyze.js';
import { World } from './sim.js';
import { Renderer } from './render.js';
import { thoughtFor, QUIZ, RULES, speedSign, TITLES } from './content.js';
import { angDiff, clamp, hav } from './geo.js';
import { inputState } from './practice.js';
import { examModel, examResult } from './exam.js';
import { loadCityRoute, CITY_PACK_URL, validateCityManifest } from './city-pack.js';
import { loadTerrain, terrainSummary } from './terrain.js';
import { hasRightCycleLane, laneTopology } from './road.js';
import { quizContext } from './quiz-context.js';

const PRESETS = [
  { name: 'Hbf → Dom', desc: 'City centre, many traffic lights', a: [52.2728, 8.0618], an: 'Osnabrück Hauptbahnhof', b: [52.2776, 8.0440], bn: 'Dom St. Peter' },
  { name: 'Dom → Hbf', desc: 'City centre • return', a: [52.2776, 8.0440], an: 'Dom St. Peter', b: [52.2728, 8.0618], bn: 'Osnabrück Hauptbahnhof' },
  { name: 'Altstadt → Wüste', desc: 'Tempo-30, right before left', a: [52.2790, 8.0420], an: 'Altstadt', b: [52.2620, 8.0300], bn: 'Wüste' },
  { name: 'Wüste → Altstadt', desc: 'Residential • return', a: [52.2620, 8.0300], an: 'Wüste', b: [52.2790, 8.0420], bn: 'Altstadt' },
  { name: 'Neumarkt → Westerberg', desc: 'Reference route • uni campus', a: [52.2727, 8.0449], an: 'Neumarkt', b: [52.2838, 8.0230], bn: 'Westerberg' },
  { name: 'Westerberg → Neumarkt', desc: 'Reference route • return trip', a: [52.2838, 8.0230], an: 'Westerberg', b: [52.2727, 8.0449], bn: 'Neumarkt' },
  { name: 'Rosenplatz → Schinkel', desc: 'Residential', a: [52.2660, 8.0545], an: 'Rosenplatz', b: [52.2800, 8.0800], bn: 'Schinkel' },
  { name: 'Schinkel → Rosenplatz', desc: 'Residential • return', a: [52.2800, 8.0800], an: 'Schinkel', b: [52.2660, 8.0545], bn: 'Rosenplatz' },
  { name: 'Hbf → Nahne', desc: 'Main roads, 50-60', a: [52.2728, 8.0618], an: 'Hauptbahnhof', b: [52.2480, 8.0620], bn: 'Nahne' },
  { name: 'Nahne → Hbf', desc: 'Main roads • return', a: [52.2480, 8.0620], an: 'Nahne', b: [52.2728, 8.0618], bn: 'Hauptbahnhof' },
  { name: 'Eversburg → Hafen', desc: 'Wide roads', a: [52.2930, 7.9980], an: 'Eversburg', b: [52.2970, 8.0400], bn: 'Hafen' },
  { name: 'Hafen → Eversburg', desc: 'Wide roads • return', a: [52.2970, 8.0400], an: 'Hafen', b: [52.2930, 7.9980], bn: 'Eversburg' },
];

const $ = id => document.getElementById(id);
const S = { from: null, to: null, model: null, world: null, running: false, paused: false, cam: 'chase', speed: 1, density: 2, mode: 'manual', input: inputState(), asked: new Set(), quiz: { right: 0, total: 0 } };
let R;

// ---------------- boot ----------------
$('btnStart').onclick = () => { $('splash').classList.add('hidden'); document.body.classList.remove('welcome'); $('inFrom').focus({ preventScroll: true }); };
R = new Renderer('map');
R.ready.catch(() => toast('Map failed to load. Check the internet connection.'));

PRESETS.forEach(p => {
  const c = document.createElement('button');
  c.type = 'button';
  c.className = 'chip';
  c.setAttribute('aria-pressed', 'false');
  const title = document.createElement('strong'), desc = document.createElement('small');
  title.textContent = p.name; desc.textContent = p.desc;
  c.append(title, desc);c.dataset.start=p.a.join(',');c.dataset.end=p.b.join(',');
  c.onclick = () => {
    setPoint('from', p.a, p.an,'de'); setPoint('to', p.b, p.bn,'de');
    document.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', String(b === c)));
    plan();
  };
  $('presets').appendChild(c);
});
// Label local packs from the deployed registry, not from assumptions about a route.
fetch(CITY_PACK_URL,{signal:AbortSignal.timeout(5000)}).then(r=>{if(!r.ok)throw Error('Registry unavailable');return r.json();}).then(data=>{
  const manifest=validateCityManifest(data);let count=0;
  for(const chip of document.querySelectorAll('.chip')){const a=chip.dataset.start.split(',').map(Number),b=chip.dataset.end.split(',').map(Number);
    if(manifest.routes.some(x=>hav(a,x.from)<12&&hav(b,x.to)<12)){chip.classList.add('local-route');chip.title='Self-hosted mapped route';count++;}}
  $('routePackStatus').textContent=count?count+' local routes':'';
}).catch(()=>{});
function collapsePlanner(collapsed) {
  $('planner').classList.toggle('collapsed', collapsed);
  const b = $('btnCollapse');
  b.textContent = collapsed ? '+' : '−';
  b.title = collapsed ? 'Expand route planner' : 'Collapse route planner';
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-expanded', String(!collapsed));
}
$('btnCollapse').onclick = () => collapsePlanner(!$('planner').classList.contains('collapsed'));
$('btnRules').onclick = showRules;
segGroup('density', v => { S.density = +v; });
segGroup('mode', v => { S.mode = v; $('chkQuiz').disabled=v==='exam'; });
segGroup('speed', v => { S.speed = +v; });
segGroup('cam', v => setCam(v));

// ---------------- points & search ----------------
const pinEls = {};
function setPoint(which, p, name, country=null) {
  invalidatePlan();
  document.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', 'false'));
  S[which] = { p, name, country };
  $(which === 'from' ? 'inFrom' : 'inTo').value = name || '';
  if (pinEls[which]) pinEls[which].remove();
  const el = document.createElement('div');
  el.className = 'pin';
  el.innerHTML = `<div style="width:18px;height:18px;border-radius:50%;border:3px solid #fff;background:${which === 'from' ? '#55e0c3' : '#ff8b79'};box-shadow:0 2px 8px rgba(0,0,0,.5)"></div>`;
  pinEls[which] = new maplibregl.Marker({ element: el }).setLngLat([p[1], p[0]]).addTo(R.map);
}
R.map.on('click', async e => {
  if (S.running) return;
  const p = [e.lngLat.lat, e.lngLat.lng];
  const which = !S.from || (S.from && S.to) ? 'from' : 'to';
  if (which === 'from' && S.to) { S.to = null; pinEls.to?.remove(); $('inTo').value = ''; }
  setPoint(which, p, '…');
  const n = await reverseName(p);
  if (S[which] && S[which].p === p) { S[which].name = n.name; S[which].country=n.country; $(which === 'from' ? 'inFrom' : 'inTo').value = n.name; }
});
for (const [inp, box, which, button] of [['inFrom','sgFrom','from','searchFrom'],['inTo','sgTo','to','searchTo']]) {
  let searchVersion=0;
  $(inp).addEventListener('input',()=>{
    searchVersion++;invalidatePlan();S[which]=null;pinEls[which]?.remove();
    document.querySelectorAll('.chip').forEach(b=>b.setAttribute('aria-pressed','false'));$(box).innerHTML='';
  });
  async function search(){
    const q=$(inp).value.trim(), version=++searchVersion;
    if(q.length<3){$(box).textContent='Enter at least 3 characters';return;}
    $(box).textContent='Searching…';$(button).disabled=true;
    try{
      const res=await searchPlace(q);
      if(version!==searchVersion)return;$(box).innerHTML='';
      res.forEach(r=>{
        const d=document.createElement('button');d.type='button';d.textContent=r.name;
        d.onclick=()=>{++searchVersion;setPoint(which,r.p,r.name,r.country);$(box).innerHTML='';R.map.flyTo({center:[r.p[1],r.p[0]],zoom:15});};
        $(box).appendChild(d);
      });
      if(!res.length)$(box).textContent='No matching place in Germany';
    }catch{if(version===searchVersion)$(box).textContent='Search temporarily unavailable';}
    finally{$(button).disabled=false;}
  }
  $(button).onclick=search;
  $(inp).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();search();}});
  $(inp).closest('.field').addEventListener('focusout',e=>{
    if(!e.currentTarget.contains(e.relatedTarget)){
      ++searchVersion;setTimeout(()=>{if(!$(inp).closest('.field').contains(document.activeElement))$(box).innerHTML='';},150);
    }
  });
}

// ---------------- planning ----------------
$('btnPlan').onclick = plan;
let planning = false, planVersion=0;
function invalidatePlan(){
  ++planVersion;
  if(S.running)return;
  S.model=S.baseModel=null;
  $('controls').classList.add('hidden');$('summary').innerHTML='';
  try{R?.clearRoute();if(R)R.model=null;}catch{}
}
async function plan() {
  if (planning) return;
  if (!S.from || !S.to) { toast('Choose a start and a destination first.'); return; }
  if (S.from.country !== 'de' || S.to.country !== 'de') { toast('German practice rules are supported only in Germany. Search for verified German places or wait for map lookup.'); return; }
  const from=S.from,to=S.to;
  invalidatePlan();const version=planVersion;
  planning = true;
  $('btnPlan').disabled = true;
  loading('Preparing the city map…');
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Map loading timed out. Check your internet connection and try again.')), 25000);
      R.ready.then(value => { clearTimeout(timeout); resolve(value); }, err => { clearTimeout(timeout); reject(err); });
    });
    if(version!==planVersion)return;
    stopLesson();
    loading('Finding the best route…');
    const cityPack=await loadCityRoute(from.p,to.p);
    if(version!==planVersion)return;
    const route = cityPack?.routing||await fetchRoute(from.p,to.p);
    if(version!==planVersion)return;
    const coords = route.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
    pinEls.from?.setLngLat(coords[0].slice().reverse());
    pinEls.to?.setLngLat(coords.at(-1).slice().reverse());
    // Routing geometry is sufficient to drive. Optional signs/scenery load without blocking.
    const model = buildModel(route,cityPack?.osm||{elements:[]});
    model.limited=model.matched<.75;model.detailsPending=!cityPack;model.cityPackVersion=cityPack?.version;model.cityPackSources=cityPack?.sources;
    model.lod2Buildings=cityPack?.lod2?.buildings||[];
    model.lod2Source=cityPack?.lod2?.source||null;
    S.model = S.baseModel = model;
    R.setRoute(model);
    showSummary(model);
    if(cityPack)loadTerrain(cityPack).then(terrain=>{
      if(!terrain||version!==planVersion||S.baseModel!==model)return;
      model.terrain=terrain;if(!S.running)showSummary(model);
    });
    if(!cityPack)fetchOsm(coords).then(osm=>{
      if(version!==planVersion||S.baseModel!==model||S.running)return;
      const detailed=buildModel(route,osm);detailed.limited=detailed.matched<.75;
      S.model=S.baseModel=detailed;
      R.setRoute(detailed);showSummary(detailed);
    }).catch(()=>{model.detailsPending=false;if(S.baseModel===model&&!S.running)showSummary(model);});
    $('controls').classList.remove('hidden');
    if (innerWidth <= 900) collapsePlanner(true);
    S.world = null;
  } catch (e) {
    console.error(e);
    if(version===planVersion)toast('Could not plan the route: ' + e.message);
  } finally { planning = false; $('btnPlan').disabled = false; loading(null); }
}

function showSummary(m) {
  const c = t => m.hazards.filter(h => t.includes(h.type)).length;
  const turns = m.turns.filter(t => t.dir === 'left' || t.dir === 'right');
  const l30 = m.seg.filter(s => s.limit <= 30).length / Math.max(1, m.seg.length);
  $('summary').innerHTML = `
    <div class="big"><b>${(m.total / 1000).toFixed(1)} km</b> · about ${Math.round(m.duration / 60)} min · ${Math.round(l30 * 100)}% at 30 or less</div>
    <div class="stats">
      <div class="stat"><b>${c(['signal', 'pedsignal'])}</b><span>Traffic lights</span></div>
      <div class="stat"><b>${c(['stop', 'give_way'])}</b><span>Stop / yield</span></div>
      <div class="stat"><b>${c(['rvl'])}</b><span>Right before left</span></div>
      <div class="stat"><b>${c(['zebra', 'crossing'])}</b><span>Crossings</span></div>
      <div class="stat"><b>${turns.filter(t => t.dir === 'left').length}</b><span>Left turns</span></div>
      <div class="stat"><b>${turns.filter(t => t.dir === 'right').length}</b><span>Right turns</span></div>
      <div class="stat"><b>${c(['roundabout'])}</b><span>Roundabouts</span></div>
      <div class="stat"><b>${Math.round(m.matched * 100)}%</b><span>OSM road match</span></div>
    </div><div class="hint">${m.cityPackVersion?'Local reference-city route package. ':''}${m.detailsPending?'Detailed signs are loading in the background. You can already drive. ':m.limited?'Detailed road data temporarily unavailable. Route geometry only; signals and signs may be missing. ':''}Mapped width: ${Math.round(m.measured * 100)}% · mapped speed: ${Math.round((m.speedCoverage||0)*100)}% · lane count: ${Math.round(m.seg.reduce((n,s,i)=>n+(s.lanes>0?m.line.cum[i+1]-m.line.cum[i]:0),0)/Math.max(1,m.total)*100)}%. Other widths and some limits are estimated; not a surveyed road model.</div>`;
  if(m.cityPackSources?.length){
    const source=document.createElement('div');source.className='hint';
    source.textContent='Data: '+[...new Set(m.cityPackSources.map(s=>s.attribution+' · '+s.licence))].join(' | ');
    $('summary').appendChild(source);
  }
  if(m.lod2Source){
    const source=document.createElement('div');source.className='hint';
    source.textContent=`${m.lod2Buildings.length} LoD2 buildings with mapped roof and wall surfaces. ${m.lod2Source.attribution}. `;
    const link=document.createElement('a');link.href=m.lod2Source.datasetUrl;link.target='_blank';link.rel='noopener';link.textContent='LGLN dataset and licence';
    source.appendChild(link);$('summary').appendChild(source);
  }
  if(m.terrain){
    const stats=terrainSummary(m.terrain);
    if(stats){
      const panel=document.createElement('section');panel.className='terrain-panel';
      const title=document.createElement('strong');title.textContent='Mapped terrain elevation';panel.append(title);
      const range=document.createElement('div');range.className='terrain-range';range.textContent=`${stats.min.toFixed(1)}–${stats.max.toFixed(1)} m NHN`;panel.append(range);
      const canvas=document.createElement('canvas');canvas.width=700;canvas.height=120;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Terrain elevation along route: '+range.textContent);panel.append(canvas);
      const ctx=canvas.getContext('2d');if(ctx){
        const y=s=>104-(s.terrainElevationM-stats.min)/Math.max(.5,stats.max-stats.min)*85;
        ctx.lineWidth=3;ctx.strokeStyle='#168779';ctx.beginPath();let started=false;
        for(const s of m.terrain.samples){if(s.terrainSampleStatus!=='bilinear'||s.terrainElevationM===null){started=false;continue;}const x=8+s.stationM/m.terrain.lengthM*684; if(started)ctx.lineTo(x,y(s));else ctx.moveTo(x,y(s));started=true;}ctx.stroke();
      }
      const hint=document.createElement('div');hint.className='hint';hint.textContent=`${Math.round(stats.coverage*100)}% sampled terrain · LGLN DGM1. Ground elevation only; road deck and vehicle grade not verified.`;panel.append(hint);
      const credit=document.createElement('a');credit.href='https://creativecommons.org/licenses/by/4.0/';credit.target='_blank';credit.rel='noopener';credit.className='hint';credit.textContent=m.terrain.source.attribution;panel.append(credit);
      $('summary').append(panel);
    }
  }
}

// ---------------- lesson ----------------
$('btnPlay').onclick = () => {
  if (!S.model) return;
  if (!S.world || S.world.done) {if(startLesson()===false)return;}
  else { S.paused = !S.paused; resetInput(false); }
  $('btnPlay').textContent = S.paused ? '▶ Continue' : '⏸ Pause';
};
$('btnRestart').onclick = () => { if (S.model) startLesson(); };
$('btnExit').onclick = () => {
  if(S.running&&S.world?.manual&&!S.world.done){const w=S.world;showEnd({...w.stats,practice:{points:w.practice.points,passed:w.practice.passed,violations:w.practice.violations}},true);}
  else { stopLesson(); R.overview(); }
};

function startLesson() {
  resetInput(true);
  const candidate=S.mode==='exam'?examModel(S.baseModel||S.model):(S.baseModel||S.model);
  if(!candidate)return false;
  if(candidate.exam&&!candidate.examEligible){toast(candidate.examBlockReason);$('btnPlay').textContent='▶ Drive';return false;}
  S.model=candidate;
  R.setRoute(S.model);R.map.stop();
  S.world = new World(S.model, { density: S.density, manual: S.mode !== 'auto', observations:S.mode!=='auto', input:S.input, quiz:S.mode!=='exam'&&$('chkQuiz').checked });
  S.world.exam=S.mode==='exam';
  $('driverControls').classList.toggle('hidden',!S.world.manual);
  $('speed').classList.toggle('hidden',S.world.manual);
  if(S.world.manual) S.speed=1;
  S.world.on(onEvent);
  S.running = true; S.paused = false; S.asked.clear(); S.pendingQuiz=[]; S.quiz = { right: 0, total: 0 };
  S.lastH = null;
  lastLim = null;
  prevH = null; wheel = 0;
  updateJourney(S.world.ego.d, 0);
  $('btnPlay').textContent = '⏸ Pause';
  $('planner').classList.add('hidden');
  $('btnCruise').classList.toggle('hidden',!S.world.manual||S.world.exam);
  for(const pin of Object.values(pinEls))pin.getElement().style.visibility='hidden';
  R.map.keyboard?.disable();
  for (const id of ['nav', 'dash', 'street', 'score', 'journey']) $(id).classList.remove('hidden');
  setCam(S.cam === 'free' ? 'chase' : S.cam);
  if(S.world.exam) think({think:'Mock exam: drive to the destination. Hold W/Gas, brake with S, signal with Q/E and check mirrors/shoulders using keys 1–4. The navigation shows your next instruction.',rule:'Simulated exam exercises may differ from actual signs. Unmapped sections use a 30 km/h exercise limit. Not an official test.'});
  else if(S.world.manual) think({think:'Hold W or Gas to accelerate. You can also tap Assisted drive to move automatically, then brake or tap again to stop the assistance.',rule:'Route-assisted practice; traffic and scoring are simulated.'});
  else think(thoughtFor('prestart'));
  updateScore();
  try{R.frame(S.world,S.cam,.016,false,0);hud(S.world,.016,false);}catch(err){console.warn('Initial scene',err);}
}
function stopLesson() {
  resetInput(true);
  S.running = false; S.world = null; S.pendingQuiz=[]; R.clearQuizActor?.();
  $('speed').classList.remove('hidden');
  R.map.keyboard?.enable();
  for(const pin of Object.values(pinEls))pin.getElement().style.visibility='';
  $('driverControls').classList.add('hidden');
  $('practiceFeedback').classList.add('hidden');
  if (R.live) { R.live = false; R.declutter(); }
  R.egoMarker?.remove();R.egoMarker=null;
  for (const id of ['nav', 'dash', 'street', 'thought', 'score', 'cockpit', 'journey', 'examScenario']) $(id).classList.add('hidden');
  $('planner').classList.remove('hidden');
  collapsePlanner(false);
  $('btnPlay').textContent = '▶ Drive';
  if (R.map.getSource('veh')) R.map.getSource('veh').setData({ type: 'FeatureCollection', features: [] });
  if (R.s3d.ready && R.s3d.scene) R.s3d.clearDynamic();
}
function setCam(v) {
  S.cam = v;
  document.querySelectorAll('#cam button').forEach(b => { const on = b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  $('cockpit').classList.toggle('hidden', !(v === 'driver' && S.running));
  $('dash').classList.toggle('driver-compact', v === 'driver');
  if (v === 'free') R.map.easeTo({ pitch: 55, zoom: 17, duration: 800 });
}

// ---------------- events → thoughts / quiz ----------------
let feedbackTimer;
function quizOccurrence(key,event){
  const object=event?.h||event?.turn||event;
  const id=object?.id??event?.busStopId??object?.dist??event?.dist??Math.round(S.world?.ego.d??0);
  return `${key}:${id}`;
}
function onEvent(type, d) {
  if(type==='practice'){
    updateScore();
    if(S.world?.exam)return;
    const el=$('practiceFeedback');
    el.textContent=(d.delta<0?d.delta+' points · ':'✓ ')+d.message;
    el.classList.toggle('penalty',d.delta<0);el.classList.remove('hidden');
    clearTimeout(feedbackTimer);feedbackTimer=setTimeout(()=>el.classList.add('hidden'),4200);
    return;
  }
  if (type === 'depart' && S.world?.manual) return;
  if (type === 'arrive') { const finishedWorld = S.world; think(thoughtFor('arrive')); setTimeout(() => { if (S.world === finishedWorld && S.running) showEnd(d.stats); }, 1200); return; }
  if(S.world?.exam)return; // No answer coaching during the mock exam.
  let qk = null;
  if(type==='approach'&&QUIZ[d.h.type]){
    qk=d.h.type;
    if(d.h.type==='zebra'&&d.schoolChild&&d.h.schoolSafety?.mapped)qk='child_zebra';
    if(d.h.type==='signal'){
      const bikeLane=hasRightCycleLane(S.world.m.segAt(d.h.stopDist));
      qk=bikeLane?'signalbike':'redsignal';
    }
  }
  if(type==='bus_depart'&&QUIZ.bus_depart)qk='bus_depart';
  if (type === 'turn' && (d.dir === 'left' || d.dir === 'right')) qk = d.dir;
  if (type === 'limit' && d.living) qk = 'living';
  else if (type === 'limit' && d.lim === 30) qk = 'limit30';
  const th = thoughtFor(type, type === 'turn' ? d : d);
  if(qk&&$('chkQuiz').checked){
    const occurrence=quizOccurrence(qk,d);
    S.pendingQuiz??=[];
    if(!S.asked.has(occurrence)&&!S.pendingQuiz.some(q=>q.id===occurrence)){
      const until=(d.h?.stopDist??d.dist??S.world.ego.d+20)+4;
      S.pendingQuiz.push({id:occurrence,key:qk,event:d,thought:th,until});
    }
  }
  if (th) think(th);
}

let thoughtTimer;
function coachVoice(){
  const voices=speechSynthesis.getVoices(),english=voices.filter(v=>/^en(?:-|_)/i.test(v.lang));
  const british=english.filter(v=>/^en[-_]gb/i.test(v.lang));
  return british.find(v=>/natural|neural|enhanced/i.test(v.name))
    ||british.find(v=>v.default)||british[0]
    ||english.find(v=>v.default)||english[0]||null;
}
function think(th) {
  if (!th) return;
  $('thought').classList.remove('hidden');
  $('thought').style.animation = 'none'; void $('thought').offsetWidth; $('thought').style.animation = '';
  $('thoughtText').textContent = th.think;
  $('ruleText').textContent = th.rule || '';
  clearTimeout(thoughtTimer);
  thoughtTimer = setTimeout(() => { if (S.running && !S.paused) $('thought').classList.add('hidden'); }, 12000);
  if ($('chkVoice').checked && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(th.think);
    const voice=coachVoice();
    u.lang=voice?.lang||'en-GB';
    if(voice)u.voice=voice;
    u.rate=.94;u.pitch=.98;u.volume=1;
    speechSynthesis.speak(u);
  }
}

function checkSceneQuiz(w){
  if(observing()||S.paused||S.cam==='free'||!S.pendingQuiz?.length||!$('chkQuiz').checked||w.exam)return;
  S.pendingQuiz=S.pendingQuiz.filter(q=>q.until>=w.ego.d&&!S.asked.has(q.id));
  for(const q of S.pendingQuiz){
    const context=quizContext(w,q.key,q.event);
    if(!context.ready)continue;
    // The rendered object must also project inside the visible part of the map
    // (not enough to merely have its data record in the world).
    if(!R.showQuizActor(w,context.actor,q.key))continue;
    S.asked.add(q.id);S.pendingQuiz=S.pendingQuiz.filter(x=>x.id!==q.id);
    askQuiz(q.key,q.thought,context.actor);return;
  }
}

function askQuiz(key, th, actor) {
  const q = key==='right'&&actor?.sharesMotorLane?{...QUIZ.right,q:'You plan to turn right. The cyclist ahead is continuing straight.',a:['Keep a safe distance and let the cyclist continue','Overtake and turn immediately in front of the cyclist','Honk to make the cyclist stop']}:QUIZ[key];
  resetInput(false); S.paused = true;
  $('thought').classList.add('hidden'); // don't show a stale coach instruction during a paused quiz
  $('btnPlay').textContent='▶ Continue';
  $('modal').classList.add('quiz-scene');
  const order = q.a.map((t, i) => ({ t, ok: i === 0 })).sort(() => Math.random() - 0.5);
  $('modalCard').innerHTML = `<div style="color:#667;font-size:12px;font-weight:700;letter-spacing:1px">SCENE PAUSED · ${TITLES[key] || (key === 'left' ? 'Left turn' : key === 'right' ? 'Right turn' : ['signalbike','redsignal'].includes(key)?'Traffic light':'Speed')}</div>
    <p class="scene-quiz-hint">Look at the highlighted road situation before answering.</p><h2>${q.q}</h2>${order.map((o, i) => `<button class="opt" data-i="${i}">${o.t}</button>`).join('')}<div class="why" id="why"></div>`;
  $('modal').classList.remove('hidden');
  $('modalCard').focus();
  $('modalCard').querySelectorAll('.opt').forEach(b => b.onclick = () => {
    const o = order[+b.dataset.i];
    S.quiz.total++; if (o.ok) S.quiz.right++;
    $('modalCard').querySelectorAll('.opt').forEach((x, i) => { x.disabled = true; if (order[i].ok) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
    $('why').innerHTML = `${o.ok ? '✅ Correct!' : '❌ Not quite.'} ${q.why}<br><br><button class="btn primary" id="qGo">Continue driving</button>`;
    $('qGo').onclick = () => { R.clearQuizActor();$('modal').classList.remove('quiz-scene');$('modal').classList.add('hidden'); S.paused = false; $('btnPlay').textContent = '⏸ Pause'; think(th); updateScore(); };
  });
}

function showEnd(st,partial=false) {
  R.clearQuizActor?.();$('modal').classList.remove('quiz-scene');
  S.paused = true;
  resetInput(false);
  const over = st.overSpeed > 1.5 ? '⚠️ Over the limit at times' : '✅ Kept to the speed limits';
  const exam=S.world?.exam&&st.practice?examResult(st.practice,!partial):null;
  $('modalCard').innerHTML = `<h2>${exam?exam.label:partial ? 'Practice summary' : '🏁 Lesson complete!'}</h2>
    <p>Distance driven <b>${(Math.min(S.world?.ego.d || 0,S.model.total) / 1000).toFixed(1)} km</b> · Time <b>${Math.floor(st.time / 60)}:${String(Math.round(st.time % 60)).padStart(2, '0')}</b> · Waits/yields <b>${st.waits}</b></p>
    <p>${over}</p>
    ${st.practice ? `<div class="result-score"><strong>${st.practice.points}<small>/100</small></strong><span>${exam?'Mock exam score':'Practice score'} · ${st.practice.passed} successful checks</span></div>
    <div class="result-list">${st.practice.violations.length ? st.practice.violations.map(v=>`<div><span>${v.message}</span><b>−${v.points}</b></div>`).join(''):'<p>No scored errors in this simulation.</p>'}</div><p class="result-note">Not an official driving test. Road data, traffic and scoring are simplified. Mock pass requires 85/100, two successful checks and no serious error.</p>` : ''}
    ${S.quiz.total ? `<p>Quiz: <b>${S.quiz.right}/${S.quiz.total}</b> correct</p>` : '<p>Tip: turn on <b>Quiz mode</b> to test yourself next time.</p>'}
    <button class="btn primary" id="eAgain">Drive again</button> <button class="btn" id="eNew">New route</button>`;
  $('modal').classList.remove('hidden');
  $('modalCard').focus();
  $('eAgain').onclick = () => { $('modal').classList.add('hidden'); startLesson(); };
  $('eNew').onclick = () => { $('modal').classList.add('hidden'); stopLesson(); R.overview(); };
}

function showRules() {
  R.clearQuizActor?.();$('modal').classList.remove('quiz-scene');
  $('modalCard').innerHTML = `<h2>📖 German road rules</h2>${RULES.map(([t, d]) => `<div class="rule-item"><b>${t}</b>: ${d}</div>`).join('')}
    <button class="btn primary" id="rClose">Close</button>`;
  $('modal').classList.remove('hidden');
  $('modalCard').focus();
  const wasPaused = S.paused; S.paused = true;
  $('rClose').onclick = () => { $('modal').classList.add('hidden'); S.paused = wasPaused; };
}

function updateScore() {
  if(S.world?.manual) {
    $('score').innerHTML=`<span class="score-title">${S.world.exam?'Mock exam':'Practice score'}${S.model?.limited?' · limited data':''}</span><strong class="score-number">${S.world.practice.points}<small>/100</small></strong><span class="score-note">${S.world.practice.passed} successful checks${S.quiz.total ? ' · Quiz '+S.quiz.right+'/'+S.quiz.total : ''}</span>`;
    return;
  }
  $('score').innerHTML = S.quiz.total ? `❓ Quiz ${S.quiz.right}/${S.quiz.total}` : `🚘 Traffic: ${['off', 'light', 'normal', 'busy'][S.density]}`;
}

// ---------------- frame loop ----------------
let last = performance.now(), prevH = null, wheel = 0, lastLim = null;
function loop(now) {
  requestAnimationFrame(loop);
  const rdt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const w = S.world;
  if (!w || !S.running) return;
  const timeBefore=w.t;
  if (!S.paused) {
    try{
    let sdt = rdt * S.speed;
    while (sdt > 0 && !S.paused) { const h = Math.min(0.04, sdt); w.step(h); sdt -= h; }
    }catch(err){console.error(err);S.paused=true;resetInput(false);$('btnPlay').textContent='▶ Continue';toast('Simulation paused. Restart the lesson to recover.');}
  }
  const blinkOn = (w.t * 1.5) % 1 < 0.5;
  try {
    R.frame(w, S.cam, rdt, blinkOn, w.t-timeBefore);
    if(!observing()&&R.observation)clearObservation();
    checkSceneQuiz(w);
  } catch (err) {
    if (!loop.err) { loop.err = err; console.error(err); R.forceSimple=true; }
  }
  try{hud(w,rdt,blinkOn);}catch(err){if(!loop.hudErr){loop.hudErr=err;console.error(err);}}
}
requestAnimationFrame(loop);
window.osnaLoop = loop;

function arc(cx, cy, r, a0, a1) {
  const p = a => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${a0 - a1 > Math.PI ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

function updateJourney(distance, seconds) {
  const total = S.model?.total || 0;
  const percent = total ? Math.round(clamp(distance / total, 0, 1) * 100) : 0;
  const remaining = Math.max(0, total - distance);
  const rem = remaining >= 1000 ? (remaining / 1000).toFixed(1) + ' km' : Math.round(remaining) + ' m';
  $('journeyPercent').textContent = percent + '%';
  $('journeyFill').style.width = percent + '%';
  $('journeyBar').setAttribute('aria-valuenow', String(percent));
  $('journeyRemaining').textContent = rem + ' left';
  const elapsed = Math.floor(seconds || 0);
  $('journeyTime').textContent = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0') + ' elapsed';
}
function hud(w, dt, blinkOn) {
  const e = w.ego, m = S.model, kmh = e.v * 3.6, lim = m.limitAt(e.d);
  const frac = clamp(kmh / 80, 0.001, 1);
  $('gSpeed').textContent = Math.round(kmh);
  $('gArc').setAttribute('d', arc(100, 110, 80, Math.PI, Math.PI - frac * Math.PI));
  $('gArc').setAttribute('stroke', kmh > lim + 2 ? '#ff625d' : '#55e0c3');
  updateJourney(e.d, w.t);
  const la = Math.PI - clamp(lim / 80, 0, 1) * Math.PI;
  const g = $('gLim');
  g.setAttribute('x1', 100 + 66 * Math.cos(la)); g.setAttribute('y1', 110 - 66 * Math.sin(la));
  g.setAttribute('x2', 100 + 94 * Math.cos(la)); g.setAttribute('y2', 110 - 94 * Math.sin(la));
  const segment=m.segAt(e.d);
  $('limitLabel').textContent=segment.scenarioLimit ? 'EXAM LIMIT' : segment.speedMapped ? 'MAPPED LIMIT' : 'EST. LIMIT';
  if (lim !== lastLim) { $('limSign').innerHTML = speedSign(lim, segment.living); lastLim = lim; }
  $('indL').classList.toggle('on', e.blink < 0 && blinkOn);
  $('indR').classList.toggle('on', e.blink > 0 && blinkOn);

  // action chip
  const WAIT = { red: '🔴 Waiting at red light', stop: '🛑 Stopped at STOP sign', yield: '⏳ Giving way', rvl: '⚠️ Giving way: right before left',
    ped: '🚶 Letting pedestrian cross', left: '⬅ Waiting for oncoming traffic', right: '🚲 Letting cyclist pass', rail: '🚂 Level crossing closed',
    clear: '⛔ Junction not clear', start: '🔑 Preparing to pull away', follow: '🚗 Queueing behind car', arrive: '🏁 Arrived' };
  let txt, cls;
  if (e.v < 0.25) { txt = WAIT[e.reason] || (w.manual?'Hold W / Gas to move':'⏸ Stopped'); cls = 'stop'; }
  else if(w.manual&&e.gripLimited&&!w.input.cruise){txt='Slow down · estimated corner grip exceeded';cls='warn';}
  else if (e.a < -0.6) { txt = e.reason && WAIT[e.reason] && !['arrive', 'start'].includes(e.reason) ? '🦶 Braking: ' + WAIT[e.reason].replace(/^\S+\s/, '').toLowerCase() : '🦶 Braking'; cls = 'warn'; }
  else if (e.a > 0.4) { txt = '⬆ Accelerating'; cls = 'go'; }
  else { txt = '➡ Cruising'; cls = ''; }
  const ac = $('action');
  if (ac.textContent !== txt) { ac.textContent = txt; ac.className = 'action ' + cls; }

  // navigation
  const nt = m.turns.find(t => t.dist > e.d - 2);
  if (nt) {
    const ARW = { left: nt.sharp ? '↰' : nt.slight ? '↖' : '←', right: nt.sharp ? '↱' : nt.slight ? '↗' : '→', uturn: '↶', roundabout: '⟳', arrive: '🏁' };
    const dd = Math.max(0, nt.dist - e.d);
    const ds = dd > 1000 ? (dd / 1000).toFixed(1) + ' km' : (dd < 50 ? Math.round(dd / 5) * 5 : Math.round(dd / 10) * 10) + ' m';
    $('navArrow').textContent = ARW[nt.dir] || '↑';
    $('navDist').textContent = ds;
    $('navName').textContent = nt.dir === 'arrive' ? (S.to?.name || 'Destination') : (nt.dir === 'roundabout' ? `Exit ${nt.exit || ''} ` : '') + (nt.name || (nt.dir === 'left' ? 'Turn left' : nt.dir === 'right' ? 'Turn right' : ''));
    $('ckNav').textContent = ARW[nt.dir] || '↑';
    $('ckNavD').textContent = ds;
  }
  const name = m.nameAt(e.d);
  const nl = m.hazards.find(h => (h.type === 'signal' || h.type === 'pedsignal') && h.stopDist > e.d - 1 && h.stopDist < e.d + 120);
  const scenario=m.hazards.find(h=>h.scenario&&h.stopDist>=e.d-2&&h.stopDist-e.d<100);
  $('examScenario').classList.toggle('hidden',!scenario);
  if(scenario)$('examScenario').textContent='SIMULATED EXERCISE · '+(scenario.examChild?'Child crossing':scenario.type==='stop'?'STOP':'Traffic signal')+' · '+Math.max(0,Math.round(scenario.stopDist-e.d))+' m';
  $('navLight').classList.toggle('hidden', !nl);
  if (nl) $('navLight').dataset.state = w.sig(nl);
  $('dash').classList.toggle('driver-compact', S.cam === 'driver');
  const topology=laneTopology(segment), own=topology.slots.filter(s=>s.direction==='forward'&&s.eligible).length;
  const lanes=topology.explicit&&!topology.ambiguous&&own>0?own+' car lane'+(own===1?'':'s')+' this direction':segment.lanes>0?segment.lanes+' mapped lane'+(segment.lanes===1?'':'s'):'lane count unavailable';
  $('street').textContent=(name?name:'Unnamed road')+' · '+lanes;

  // cockpit
  if (S.cam === 'driver') {
    const h = e.rh ?? 0;
    const rate = S.world.manual ? (Number(S.input.right)-Number(S.input.left))*23 : prevH === null ? 0 : angDiff(prevH, h) / Math.max(dt, 1e-3);
    wheel += (clamp(rate * 9, -420, 420) - wheel) * Math.min(1, dt * 6);
    $('wheel').setAttribute('transform', `translate(480 330) rotate(${wheel.toFixed(1)})`);
    $('ckSpeed').textContent = Math.round(kmh);
    $('ckArc').setAttribute('d', arc(0, 0, 74, Math.PI * 1.25, Math.PI * 1.25 - frac * Math.PI * 1.5));
    $('ckL').setAttribute('opacity', e.blink < 0 && blinkOn ? 1 : 0.15);
    $('ckR').setAttribute('opacity', e.blink > 0 && blinkOn ? 1 : 0.15);
  }
  prevH = e.rh ?? null;
}

// ---------------- helpers ----------------
function segGroup(id, fn) {
  const buttons = [...document.querySelectorAll(`#${id} button`)];
  buttons.forEach(b => {
    b.setAttribute('aria-pressed', String(b.classList.contains('on')));
    b.onclick = () => {
      buttons.forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      fn(b.dataset.v);
    };
  });
}
function loading(t) { $('loading').classList.toggle('hidden', !t); if (t) $('loadingText').textContent = t; }
function toast(t) { const el = $('toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(el._t); el._t = setTimeout(() => (el.style.display = 'none'), 4500); }

const keyMap = {KeyW:'throttle',ArrowUp:'throttle',KeyS:'brake',ArrowDown:'brake',KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right',KeyQ:'signalLeft',KeyE:'signalRight'};
const pressedKeys = new Set(), heldButtons = new Set();
let cruise=false;
$('btnCruise').onclick=()=>{if(!driveActive()||S.world.exam)return;cruise=!cruise;syncDriveInput();};
const driveActive = () => S.running && !S.paused && S.world?.manual && $('modal').classList.contains('hidden');
function syncDriveInput(){
  for(const name of ['throttle','brake','left','right']) S.input[name]=heldButtons.has(name)||[...pressedKeys].some(k=>keyMap[k]===name);
  if(S.input.brake)cruise=false;
  S.input.cruise=cruise; $('btnCruise').setAttribute('aria-pressed',String(cruise));$('btnCruise').textContent=cruise?'Stop assistance':'Assisted drive';
  document.querySelectorAll('[data-drive]').forEach(b=>{
    const n=b.dataset.drive, active=n==='signalLeft'?S.input.signal===-1:n==='signalRight'?S.input.signal===1:!!S.input[n];
    b.classList.toggle('pressed',active);if(n.startsWith('signal'))b.setAttribute('aria-pressed',String(active));
  });
}
function resetInput(signal){
  clearObservation(); pressedKeys.clear(); heldButtons.clear();cruise=false; if(signal)S.input.signal=0; syncDriveInput();
}
const observationKeys={Digit1:'mirrorLeft',Digit2:'mirrorRight',Digit3:'shoulderLeft',Digit4:'shoulderRight'};
function observing(){return R.observation?.world===S.world&&performance.now()<R.observation.expiresAt;}
function clearObservation(){if(!R.observation)return;R.observation=null;$('observationStatus').classList.add('hidden');$('cockpit').classList.toggle('hidden',!(S.cam==='driver'&&S.running));}
function observationView(action){
  if(!driveActive())return;
  if(S.cam==='free')setCam('chase');
  S.world.observe(action);
  const left=action.endsWith('Left'),mirror=action.startsWith('mirror');
  R.observation={world:S.world,expiresAt:performance.now()+1200,angle:(left?-1:1)*(mirror?145:105)};
  $('cockpit').classList.add('hidden');
  $('observationStatus').textContent=(left?'Left':'Right')+(mirror?' rear observation':' shoulder observation');
  $('observationStatus').classList.remove('hidden');
}
document.querySelectorAll('[data-observe]').forEach(b=>b.onclick=()=>observationView(b.dataset.observe));
function toggleIndicator(n){const val=n==='signalLeft'?-1:1;S.input.signal=S.input.signal===val?0:val; syncDriveInput();}
document.querySelectorAll('[data-drive]').forEach(b=>{
  const n=b.dataset.drive;
  if(n.startsWith('signal')){b.onclick=()=>{if(driveActive())toggleIndicator(n);};return;}
  b.addEventListener('pointerdown',e=>{if(!driveActive())return;e.preventDefault();b.setPointerCapture(e.pointerId);heldButtons.add(n);syncDriveInput();});
  for(const type of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(type,()=>{heldButtons.delete(n);syncDriveInput();});
});
document.addEventListener('keydown',e=>{
  if(e.target.closest('input,textarea,select,[contenteditable]'))return;
  if(e.code==='Space'&&S.running&&$('modal').classList.contains('hidden')&&!e.target.closest('button,[role="button"]')){
    e.preventDefault(); if(!e.repeat)$('btnPlay').click();return;
  }
  if(observationKeys[e.code]&&driveActive()){e.preventDefault();if(!e.repeat)observationView(observationKeys[e.code]);return;}
  const action=keyMap[e.code];if(!action||!driveActive())return;
  e.preventDefault();if(action.startsWith('signal')){if(!e.repeat)toggleIndicator(action);}
  else{pressedKeys.add(e.code);syncDriveInput();}
});
document.addEventListener('keyup',e=>{if(pressedKeys.delete(e.code)){e.preventDefault();syncDriveInput();}});
window.addEventListener('blur',()=>resetInput(false));
document.addEventListener('visibilitychange',()=>{if(document.hidden){resetInput(false);if(S.running&&S.world?.manual&&!S.paused){S.paused=true;$('btnPlay').textContent='▶ Continue';}}});
window.osna = S; // handy for debugging in the console
window.osnaR = R;
