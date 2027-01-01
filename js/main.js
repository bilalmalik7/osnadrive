// App wiring: planner UI, lesson loop, HUD, thoughts, quiz, voice.
import { fetchRoute, fetchOsm, searchPlace, reverseName } from './data.js';
import { buildModel } from './analyze.js';
import { World } from './sim.js';
import { Renderer } from './render.js';
import { thoughtFor, QUIZ, RULES, speedSign, TITLES } from './content.js';
import { angDiff, clamp } from './geo.js';

const PRESETS = [
  { name: 'Hbf → Dom', desc: 'City centre, many traffic lights', a: [52.2728, 8.0618], an: 'Osnabrück Hauptbahnhof', b: [52.2776, 8.0440], bn: 'Dom St. Peter' },
  { name: 'Altstadt → Wüste', desc: 'Tempo-30, right before left', a: [52.2790, 8.0420], an: 'Altstadt', b: [52.2620, 8.0300], bn: 'Wüste' },
  { name: 'Neumarkt → Westerberg', desc: 'Uni campus', a: [52.2727, 8.0449], an: 'Neumarkt', b: [52.2838, 8.0230], bn: 'Westerberg' },
  { name: 'Rosenplatz → Schinkel', desc: 'Residential', a: [52.2660, 8.0545], an: 'Rosenplatz', b: [52.2800, 8.0800], bn: 'Schinkel' },
  { name: 'Hbf → Nahne', desc: 'Main roads, 50-60', a: [52.2728, 8.0618], an: 'Hauptbahnhof', b: [52.2480, 8.0620], bn: 'Nahne' },
  { name: 'Eversburg → Hafen', desc: 'Wide roads', a: [52.2930, 7.9980], an: 'Eversburg', b: [52.2970, 8.0400], bn: 'Hafen' },
];

const $ = id => document.getElementById(id);
const S = { from: null, to: null, model: null, world: null, running: false, paused: false, cam: 'chase', speed: 1, density: 2, asked: new Set(), quiz: { right: 0, total: 0 } };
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
  c.append(title, desc);
  c.onclick = () => {
    setPoint('from', p.a, p.an); setPoint('to', p.b, p.bn);
    document.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', String(b === c)));
    plan();
  };
  $('presets').appendChild(c);
});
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
segGroup('speed', v => { S.speed = +v; });
segGroup('cam', v => setCam(v));

// ---------------- points & search ----------------
const pinEls = {};
function setPoint(which, p, name) {
  document.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', 'false'));
  S[which] = { p, name };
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
  if (S[which] && S[which].p === p) { S[which].name = n; $(which === 'from' ? 'inFrom' : 'inTo').value = n; }
});
for (const [inp, box, which] of [['inFrom', 'sgFrom', 'from'], ['inTo', 'sgTo', 'to']]) {
  let timer, searchVersion = 0;
  $(inp).addEventListener('input', () => {
    const version = ++searchVersion;
    clearTimeout(timer);
    S[which] = null;
    pinEls[which]?.remove();
    document.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', 'false'));
    $(box).innerHTML = '';
    const q = $(inp).value.trim();
    if (q.length < 3) { $(box).innerHTML = ''; return; }
    timer = setTimeout(async () => {
      try {
        const res = await searchPlace(q);
        if (version !== searchVersion) return;
        $(box).innerHTML = '';
        res.forEach(r => {
          const d = document.createElement('button');
          d.type = 'button';
          d.textContent = r.name;
          d.onclick = () => { ++searchVersion; setPoint(which, r.p, r.name); $(box).innerHTML = ''; R.map.flyTo({ center: [r.p[1], r.p[0]], zoom: 15 }); };
          $(box).appendChild(d);
        });
        if (!res.length) $(box).innerHTML = '<div>No match in Osnabrück</div>';
      } catch { if (version === searchVersion) $(box).innerHTML = ''; }
    }, 450);
  });
  // Keep suggestions open while keyboard focus moves through the results.
  $(inp).closest('.field').addEventListener('focusout', e => {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      clearTimeout(timer); ++searchVersion;
      setTimeout(() => { if (!$(inp).closest('.field').contains(document.activeElement)) $(box).innerHTML = ''; }, 150);
    }
  });
}

// ---------------- planning ----------------
$('btnPlan').onclick = plan;
let planning = false;
async function plan() {
  if (planning) return;
  if (!S.from || !S.to) { toast('Choose a start and a destination first.'); return; }
  planning = true;
  $('btnPlan').disabled = true;
  loading('Preparing the city map…');
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Map loading timed out. Check your internet connection and try again.')), 25000);
      R.ready.then(value => { clearTimeout(timeout); resolve(value); }, err => { clearTimeout(timeout); reject(err); });
    });
    stopLesson();
    loading('Finding the best route…');
    const route = await fetchRoute(S.from.p, S.to.p);
    loading('Reading signs, traffic lights and speed limits from OpenStreetMap…');
    const coords = route.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
    const osm = await fetchOsm(coords);
    const model = buildModel(route, osm);
    S.model = model;
    R.setRoute(model);
    showSummary(model);
    $('controls').classList.remove('hidden');
    if (innerWidth <= 900) collapsePlanner(true);
    S.world = null;
  } catch (e) {
    console.error(e);
    toast('Could not plan the route: ' + e.message);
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
      <div class="stat"><b>${Math.round(m.matched * 100)}%</b><span>Road data match</span></div>
    </div>`;
}

// ---------------- lesson ----------------
$('btnPlay').onclick = () => {
  if (!S.model) return;
  if (!S.world || S.world.done) startLesson();
  else S.paused = !S.paused;
  $('btnPlay').textContent = S.paused ? '▶ Continue' : '⏸ Pause';
};
$('btnRestart').onclick = () => { if (S.model) startLesson(); };
$('btnExit').onclick = () => { stopLesson(); R.overview(); };

function startLesson() {
  S.world = new World(S.model, { density: S.density });
  S.world.on(onEvent);
  S.running = true; S.paused = false; S.asked.clear(); S.quiz = { right: 0, total: 0 };
  S.lastH = null;
  lastLim = null;
  prevH = null; wheel = 0;
  updateJourney(0, 0);
  $('btnPlay').textContent = '⏸ Pause';
  $('planner').classList.add('hidden');
  for (const id of ['nav', 'dash', 'street', 'score', 'journey']) $(id).classList.remove('hidden');
  setCam(S.cam === 'free' ? 'chase' : S.cam);
  think(thoughtFor('prestart'));
  updateScore();
}
function stopLesson() {
  S.running = false; S.world = null;
  if (R.live) { R.live = false; R.declutter(); }
  for (const id of ['nav', 'dash', 'street', 'thought', 'score', 'cockpit', 'journey']) $(id).classList.add('hidden');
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
function onEvent(type, d) {
  if (type === 'arrive') { const finishedWorld = S.world; think(thoughtFor('arrive')); setTimeout(() => { if (S.world === finishedWorld && S.running) showEnd(d.stats); }, 1200); return; }
  let qk = null;
  if (type === 'approach' && QUIZ[d.h.type]) qk = d.h.type;
  if (type === 'turn' && (d.dir === 'left' || d.dir === 'right')) qk = d.dir;
  if (type === 'limit' && d.living) qk = 'living';
  else if (type === 'limit' && d.lim === 30) qk = 'limit30';
  const th = thoughtFor(type, type === 'turn' ? d : d);
  if (qk && $('chkQuiz').checked && !S.asked.has(qk)) { S.asked.add(qk); askQuiz(qk, th); return; }
  if (th) think(th);
}

let thoughtTimer;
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
    u.lang = 'en-GB'; u.rate = 1.02;
    speechSynthesis.speak(u);
  }
}

function askQuiz(key, th) {
  const q = QUIZ[key];
  S.paused = true;
  const order = q.a.map((t, i) => ({ t, ok: i === 0 })).sort(() => Math.random() - 0.5);
  $('modalCard').innerHTML = `<div style="color:#667;font-size:12px;font-weight:700;letter-spacing:1px">❓ QUIZ · ${TITLES[key] || (key === 'left' ? 'Left turn' : key === 'right' ? 'Right turn' : 'Speed')}</div>
    <h2>${q.q}</h2>${order.map((o, i) => `<button class="opt" data-i="${i}">${o.t}</button>`).join('')}<div class="why" id="why"></div>`;
  $('modal').classList.remove('hidden');
  $('modalCard').focus();
  $('modalCard').querySelectorAll('.opt').forEach(b => b.onclick = () => {
    const o = order[+b.dataset.i];
    S.quiz.total++; if (o.ok) S.quiz.right++;
    $('modalCard').querySelectorAll('.opt').forEach((x, i) => { x.disabled = true; if (order[i].ok) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
    $('why').innerHTML = `${o.ok ? '✅ Correct!' : '❌ Not quite.'} ${q.why}<br><br><button class="btn primary" id="qGo">Continue driving</button>`;
    $('qGo').onclick = () => { $('modal').classList.add('hidden'); S.paused = false; $('btnPlay').textContent = '⏸ Pause'; think(th); updateScore(); };
  });
}

function showEnd(st) {
  S.paused = true;
  const over = st.overSpeed > 30 ? '⚠️ Over the limit at times' : '✅ Kept to the speed limits';
  $('modalCard').innerHTML = `<h2>🏁 Lesson complete!</h2>
    <p>Distance <b>${(S.model.total / 1000).toFixed(1)} km</b> · Time <b>${Math.floor(st.time / 60)}:${String(Math.round(st.time % 60)).padStart(2, '0')}</b> · Waits/yields <b>${st.waits}</b></p>
    <p>${over}</p>
    ${S.quiz.total ? `<p>Quiz: <b>${S.quiz.right}/${S.quiz.total}</b> correct</p>` : '<p>Tip: turn on <b>Quiz mode</b> to test yourself next time.</p>'}
    <button class="btn primary" id="eAgain">Drive again</button> <button class="btn" id="eNew">New route</button>`;
  $('modal').classList.remove('hidden');
  $('modalCard').focus();
  $('eAgain').onclick = () => { $('modal').classList.add('hidden'); startLesson(); };
  $('eNew').onclick = () => { $('modal').classList.add('hidden'); stopLesson(); R.overview(); };
}

function showRules() {
  $('modalCard').innerHTML = `<h2>📖 German road rules</h2>${RULES.map(([t, d]) => `<div class="rule-item"><b>${t}</b>: ${d}</div>`).join('')}
    <button class="btn primary" id="rClose">Close</button>`;
  $('modal').classList.remove('hidden');
  $('modalCard').focus();
  const wasPaused = S.paused; S.paused = true;
  $('rClose').onclick = () => { $('modal').classList.add('hidden'); S.paused = wasPaused; };
}

function updateScore() {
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
  if (!S.paused) {
    let sdt = rdt * S.speed;
    while (sdt > 0 && !S.paused) { const h = Math.min(0.04, sdt); w.step(h); sdt -= h; }
  }
  const blinkOn = (w.t * 1.5) % 1 < 0.5;
  try {
    R.frame(w, S.cam, rdt, blinkOn);
    hud(w, rdt, blinkOn);
  } catch (err) {
    if (!loop.err) { loop.err = err; console.error(err); }
  }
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
  if (lim !== lastLim) { $('limSign').innerHTML = speedSign(lim, m.segAt(e.d).living); lastLim = lim; }
  $('indL').classList.toggle('on', e.blink < 0 && blinkOn);
  $('indR').classList.toggle('on', e.blink > 0 && blinkOn);

  // action chip
  const WAIT = { red: '🔴 Waiting at red light', stop: '🛑 Stopped at STOP sign', yield: '⏳ Giving way', rvl: '⚠️ Giving way: right before left',
    ped: '🚶 Letting pedestrian cross', left: '⬅ Waiting for oncoming traffic', right: '🚲 Letting cyclist pass', rail: '🚂 Level crossing closed',
    clear: '⛔ Junction not clear', start: '🔑 Preparing to pull away', follow: '🚗 Queueing behind car', arrive: '🏁 Arrived' };
  let txt, cls;
  if (e.v < 0.25) { txt = WAIT[e.reason] || '⏸ Stopped'; cls = 'stop'; }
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
  $('navLight').classList.toggle('hidden', !nl);
  if (nl) $('navLight').dataset.state = w.sig(nl);
  $('dash').classList.toggle('driver-compact', S.cam === 'driver');
  $('street').textContent = name ? `📍 ${name}` : '📍 Unnamed road';

  // cockpit
  if (S.cam === 'driver') {
    const h = e.rh ?? 0;
    const rate = prevH === null ? 0 : angDiff(prevH, h) / Math.max(dt, 1e-3);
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

document.addEventListener('keydown', e => {
  if (e.key === ' ' && S.running && $('modal').classList.contains('hidden') &&
      !e.target.closest('button, input, textarea, select, [contenteditable], [role="button"]')) {
    e.preventDefault(); $('btnPlay').click();
  }
});
window.osna = S; // handy for debugging in the console
window.osnaR = R;
