// Texts, German road-sign graphics, driver thoughts and quiz questions.

export const SIGNS = {
  stop: `<svg viewBox="0 0 100 100"><polygon points="30,2 70,2 98,30 98,70 70,98 30,98 2,70 2,30" fill="#c1121f" stroke="#fff" stroke-width="5"/><text x="50" y="61" font-size="28" font-weight="900" fill="#fff" text-anchor="middle" font-family="Arial">STOP</text></svg>`,
  give_way: `<svg viewBox="0 0 100 90"><polygon points="5,5 95,5 50,85" fill="#fff" stroke="#c1121f" stroke-width="9" stroke-linejoin="round"/></svg>`,
  rvl: `<svg viewBox="0 0 100 90"><polygon points="50,5 95,85 5,85" fill="#fff" stroke="#c1121f" stroke-width="9" stroke-linejoin="round"/><path d="M40 44 L60 72 M60 44 L40 72" stroke="#111" stroke-width="7" stroke-linecap="round"/></svg>`,
  living_exit: `<svg viewBox="0 0 100 100"><rect x="3" y="10" width="94" height="80" rx="6" fill="#1d4ed8" stroke="#fff" stroke-width="4"/><path d="M14 78 L14 52 L30 40 L46 52 L46 78 Z" fill="#fff"/><circle cx="66" cy="44" r="6" fill="#fff"/><path d="M66 52 L62 70 M66 52 L72 70 M60 60 L74 58" stroke="#fff" stroke-width="5" stroke-linecap="round"/><path d="M8 20 L92 86" stroke="#c1121f" stroke-width="7"/></svg>`,
  zebra: `<svg viewBox="0 0 100 100"><rect x="3" y="3" width="94" height="94" rx="8" fill="#1d4ed8" stroke="#fff" stroke-width="4"/><polygon points="50,12 90,86 10,86" fill="#fff"/><circle cx="50" cy="40" r="6"/><path d="M50 47 L45 62 L39 76 M50 47 L54 62 L61 76 M43 54 L58 57" stroke="#000" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M22 80 H78" stroke="#000" stroke-width="4" stroke-dasharray="6 4"/></svg>`,
  childrenWarning: `<svg viewBox="0 0 100 90"><polygon points="50,4 96,84 4,84" fill="#fff" stroke="#c1121f" stroke-width="9" stroke-linejoin="round"/><circle cx="42" cy="35" r="6" fill="#111"/><path d="M42 43 L38 59 L30 71 M39 52 L29 60 M57 43 L53 58 L62 70 M54 51 L64 59" stroke="#111" stroke-width="5" stroke-linecap="round" fill="none"/><circle cx="57" cy="37" r="4" fill="#111"/></svg>`,
  crossing: `<svg viewBox="0 0 100 90"><polygon points="50,5 95,85 5,85" fill="#fff" stroke="#c1121f" stroke-width="9" stroke-linejoin="round"/><circle cx="50" cy="38" r="6"/><path d="M50 45 L46 60 L41 74 M50 45 L54 60 L59 74 M44 52 L57 55" stroke="#000" stroke-width="5" stroke-linecap="round" fill="none"/></svg>`,
  roundabout: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" fill="#1d4ed8" stroke="#fff" stroke-width="4"/><g fill="none" stroke="#fff" stroke-width="8"><path d="M50 22 A28 28 0 0 1 75 62"/><path d="M69 73 A28 28 0 0 1 27 66"/><path d="M23 56 A28 28 0 0 1 42 23"/></g><g fill="#fff"><path d="M38 14 L52 22 L38 31Z"/><path d="M83 60 L73 71 L68 57Z"/><path d="M17 68 L23 52 L32 64Z"/></g></svg>`,
  rail: `<svg viewBox="0 0 100 100"><g transform="rotate(45 50 50)"><rect x="43" y="2" width="14" height="96" fill="#fff" stroke="#c1121f" stroke-width="4"/><rect x="2" y="43" width="96" height="14" fill="#fff" stroke="#c1121f" stroke-width="4"/></g></svg>`,
  camera: `<svg viewBox="0 0 100 100"><rect x="4" y="4" width="92" height="92" rx="12" fill="#222"/><rect x="18" y="34" width="64" height="40" rx="6" fill="#ffd200"/><circle cx="50" cy="54" r="13" fill="#222"/><rect x="36" y="24" width="28" height="12" fill="#ffd200"/></svg>`,
  bus: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#ffd200" stroke="#0a7d3b" stroke-width="8"/><text x="50" y="68" font-size="52" font-weight="900" fill="#0a7d3b" text-anchor="middle" font-family="Arial">H</text></svg>`,
  priority: `<svg viewBox="0 0 100 100"><rect x="20" y="20" width="60" height="60" transform="rotate(45 50 50)" fill="#ffd200" stroke="#fff" stroke-width="9"/></svg>`,
};

export function speedSign(v, living) {
  if (living) return SIGNS.living_exit.replace('<path d="M8 20 L92 86" stroke="#c1121f" stroke-width="7"/>', '');
  return `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#fff" stroke="#c1121f" stroke-width="10"/><text x="50" y="${v >= 100 ? 64 : 66}" font-size="${v >= 100 ? 36 : 44}" font-weight="900" fill="#111" text-anchor="middle" font-family="Arial">${v}</text></svg>`;
}

export const TITLES = {
  signal: 'Traffic light', pedsignal: 'Pedestrian light', stop: 'STOP sign', give_way: 'Give way (Vorfahrt achten)',
  rvl: 'Right before left', living_exit: 'Leaving a play street', zebra: 'Zebra crossing', crossing: 'Pedestrian crossing',
  roundabout: 'Roundabout', rail: 'Level crossing', camera: 'Speed camera', bus: 'Bus stop', bus_depart: 'Bus pulling out',
};

// First-person thoughts of the driver. {think, rule}
export function thoughtFor(type, d = {}) {
  const h = d.h || {};
  switch (type) {
    case 'prestart': return { think: 'Seat, mirrors, seatbelt: done. Brake pedal down, engine on, first gear.', rule: 'Before pulling away: mirror, indicate left, shoulder check over the left shoulder.' };
    case 'depart': return { think: 'Mirror, indicator left, shoulder check… all clear. Pulling away gently.', rule: 'Pulling away from the kerb: you must not endanger anyone (§10 StVO).' };
    case 'limit':
      if (d.living) return { think: 'Play street! Walking speed only. People and children may be on the whole road.', rule: 'Verkehrsberuhigter Bereich: walking speed (about 7 km/h), pedestrians may use the whole street.' };
      return d.lim < d.prev
        ? { think: `Limit drops to ${d.lim}. Foot off the gas, brake gently before the sign.`, rule: d.lim === 30 ? 'Tempo-30 zone: watch for unsigned junctions, they are usually right before left.' : `New limit: ${d.lim} km/h from the sign onward.` }
        : { think: `Now ${d.lim} allowed. I speed up smoothly, not faster than the traffic allows.`, rule: `Speed limit ${d.lim} km/h. A limit is a maximum, not a target.` };
    case 'approach': return approach(h, d);
    case 'turn': return turnThought(d);
    case 'rbexit': return { think: 'My exit is next. Indicator right, mirror, check for cyclists, then leave the roundabout.', rule: 'Roundabout: indicate right only when leaving.' };
    case 'bus_depart': return { think: 'The bus is indicating left to pull away. I ease off and let it merge when safe.', rule: 'StVO §20(5): Allow a scheduled or school bus to leave a marked stop; wait if needed.' };
    case 'wait': return waitThought(d);
    case 'go': return goThought(d);
    case 'redyellow': return { think: 'Red and yellow together: get ready. First gear in, but I wait for green.', rule: 'Red+yellow means "get ready". You may only go on green.' };
    case 'follow': return { think: 'The car in front is braking. I keep my distance, about 2 seconds.', rule: 'Rule of thumb: distance = half the speedometer in metres (50 km/h → 25 m).' };
    case 'arrive': return { think: 'Destination. Indicate right, park at the kerb, handbrake on, engine off. Check the mirror before opening the door.', rule: 'Parking: at least 5 m from a junction, not in front of driveways.' };
    default: return null;
  }
}

function approach(h, d) {
  switch (h.type) {
    case 'signal': case 'pedsignal':
      if (d.state === 'green') return { think: 'Green light ahead, but it can change. Foot ready over the brake.', rule: 'Yellow: stop if you can do it safely. Red: stop before the line.' };
      if (d.state === 'yellow') return { think: 'Yellow! Can I still stop safely? Then I stop.', rule: 'Yellow means stop, unless braking would be dangerous.' };
      return { think: 'The light is red. I brake early and smoothly and stop before the white line.', rule: 'Red: stop before the stop line. Never in the pedestrian crossing.' };
    case 'stop': return { think: 'STOP sign. Full stop at the line, wheels not moving, then look left, right, left.', rule: 'At a STOP sign you must stop completely, even if the road is empty.' };
    case 'give_way': return h.inferred
      ? { think: 'I join a bigger road here. I slow down and let the traffic on it go first.', rule: 'Joining a bigger road: usually a "Vorfahrt achten" sign. Give way to crossing traffic.' }
      : { think: 'Give-way sign. I slow down and look both ways. I only stop if someone is coming.', rule: 'Vorfahrt achten: crossing traffic has priority, be ready to stop.' };
    case 'rvl': return { think: d.busy ? 'No signs. A car is coming from the right, it goes first. I slow down.' : 'No signs, no lights: right before left. I slow down and look right.', rule: 'Rechts vor links: at junctions without signs, traffic from the right goes first.' };
    case 'living_exit': return { think: 'I leave the play street. I must let everyone else go first.', rule: 'Leaving a verkehrsberuhigter Bereich: you yield to all traffic (§10 StVO).' };
    case 'zebra': return d.schoolChild&&h.schoolSafety
      ? { think: 'A simulated child is waiting at the mapped zebra crossing. I slow early, stop before the crossing and wait until they are safely across.', rule: 'At a zebra crossing, pedestrians who want to cross have priority. No overtaking.' }
      : { think: d.busy ? 'Someone is waiting at the zebra crossing. I stop and let them cross.' : 'Zebra crossing ahead. Nobody there… I stay ready to brake.', rule: 'Zebra crossing: pedestrians who want to cross have priority. No overtaking.' };
    case 'crossing': return { think: 'Unmarked crossing point. I slow down and watch carefully for anyone crossing.', rule: 'Without zebra markings there is no zebra-crossing priority, but I still take particular care and stop if needed.' };
    case 'roundabout': return { think: 'Roundabout ahead. Cars inside have priority. No indicator when entering.', rule: 'Roundabout: give way to traffic inside. Indicate right only before your exit.' };
    case 'rail': return { think: 'Level crossing. I look and listen. If the red light flashes, I stop.', rule: 'Stop when the red light flashes or the barriers move. Never stop on the tracks.' };
    case 'camera': return { think: 'Speed camera. I check the speedometer. I respect the limit everywhere, not just here.', rule: 'Fines and points in Flensburg. In the probation period (Probezeit) it is stricter.' };
    case 'bus': return d.bus
      ? { think: 'A bus is stopped at the marked stop with its hazard lights on. I wait behind it and watch for passengers.', rule: 'StVO §20(4): If passing a bus using hazard lights at a stop, use walking speed, leave enough room, and wait if needed.' }
      : { think: `Bus stop${h.name ? ' ' + h.name : ''}. People may step onto the road.`, rule: 'I slow down and watch for passengers entering or leaving the bus.' };
    default: return null;
  }
}

function turnThought(t) {
  const road = t.name ? ` into ${t.name}` : '';
  switch (t.dir) {
    case 'right': return { think: `Right turn${road}. Mirror, signal right in time, slow down, then shoulder-check for cyclists before turning.`, rule: 'When turning right, yield to cyclists travelling in the same direction alongside you. Take particular care for pedestrians crossing the road you are entering and stop if needed (§9(3) StVO).' };
    case 'left': return { think: `Left turn${road}. Mirror, indicator left, move to the centre. Oncoming traffic goes first.`, rule: 'Yield to oncoming traffic; take particular care for pedestrians crossing the road you are entering and stop if needed (§9(3) StVO).' };
    case 'uturn': return { think: 'I need to turn around. Only where allowed, and with a full look around.', rule: 'Turning around must not endanger anyone.' };
    case 'roundabout': return { think: `Roundabout, exit ${t.exit || ''}${road}. I give way to cars already inside.`, rule: 'No indicator when entering. Indicate right before your exit.' };
    case 'arrive': return { think: 'Almost there. I look for a safe place to stop.', rule: 'Stopping: not within 5 m of a junction, not on zebra crossings, not at bus stops.' };
    default: return null;
  }
}

function waitThought(d) {
  switch (d.reason) {
    case 'red': return { think: d.state === 'yellow' ? 'Yellow, I could stop safely, so I stopped.' : 'Red. I wait behind the line with my foot on the brake.', rule: 'While waiting: foot on the brake, watch the light and the traffic.' };
    case 'stop': return { think: 'Full stop. Counting "21, 22". Left, right, left…', rule: 'Stop means the wheels stop completely.' };
    case 'yield': return { think: 'A car with priority is coming. I wait.', rule: 'Give way means: the other driver must not need to brake because of you.' };
    case 'rvl': return { think: 'The car from the right has priority. I wait for it.', rule: 'Rechts vor links.' };
    case 'ped': return { think: 'I stop and let the pedestrian cross. No rushing them.', rule: 'Wait until the pedestrian has crossed.' };
    case 'left': return { think: 'Oncoming car goes straight. I wait in the junction with the wheels straight.', rule: 'Keep the wheels straight while waiting. If someone hits you from behind you will not be pushed into oncoming traffic.' };
    case 'right': return { think: 'A cyclist is going straight on my right. I let them pass first.', rule: 'Shoulder check (Schulterblick) right, before every right turn.' };
    case 'rail': return { think: 'Red light flashing at the level crossing. I wait before the Andreaskreuz.', rule: 'Wait until the barriers are fully open.' };
    case 'clear': return { think: 'Green, but the junction is not clear yet. I wait.', rule: 'Never drive into a junction you cannot leave.' };
    default: return null;
  }
}

function goThought(d) {
  switch (d.reason) {
    case 'red': return { think: 'Green! Junction clear? Yes. I pull away.', rule: 'On green, still check for late pedestrians or cars running the red light.' };
    case 'stop': return { think: 'Clear on both sides. I pull away slowly.', rule: 'After stopping, creep forward if you cannot see.' };
    case 'left': return { think: 'Gap in the oncoming traffic, it is clear. I turn left now.', rule: 'Pedestrians in the road you turn into also go first.' };
    case 'right': return { think: 'The cyclist has passed. Another shoulder check, then I turn.', rule: '' };
    case 'ped': return { think: 'The pedestrian is across. I continue carefully.', rule: '' };
    default: return { think: 'All clear. I continue.', rule: '' };
  }
}

// Quiz per hazard/turn type. Answer 0 is correct; options are shuffled at display time.
export const QUIZ = {
  stop: { q: 'A STOP sign, the road looks empty. What do you do?', a: ['Stop completely at the line, look, then go', 'Roll through slowly in 1st gear', 'Only stop if a car is coming'], why: 'At a STOP sign you must always stop completely.' },
  give_way: { q: '"Vorfahrt achten" sign. What does it mean?', a: ['Slow down, be ready to stop, let crossing traffic go first', 'You must always stop', 'You have priority'], why: 'Give way: stop only if crossing traffic is coming.' },
  signal: { q: 'The light turns yellow. You are very close to the line at 50 km/h. What is right?', a: ['Go through carefully, braking hard would be dangerous', 'Brake as hard as possible', 'Accelerate hard'], why: 'Yellow: stop if it is safe. If you are too close, you may pass.' },
  redsignal: { q: 'The traffic light for your lane is red. What must you do?', a: ['Stop before the stop line and wait', 'Drive through if the road looks clear', 'Honk and continue'], why: 'Stop at the red signal and wait for permission to proceed.' },
  signalbike: { q: 'A cyclist has arrived beside you at the red traffic light. What is the correct response?', a: ['Stop before the line, leave safe space and check the cyclist before moving', 'Move into the cycle lane to get ahead', 'Turn across the cyclist without checking'], why: 'Respect the signal, keep the cycle lane clear, and check for cyclists before moving or turning.' },
  pedsignal: { q: 'The pedestrian light shows red for you, but nobody is crossing.', a: ['Stop and wait for green', 'Drive on, nobody is there', 'Drive slowly through'], why: 'Red is red, with or without pedestrians.' },
  zebra: { q: 'A pedestrian waits at a zebra crossing.', a: ['Stop and let them cross', 'Pass, they have not stepped on it yet', 'Honk to warn them'], why: 'Pedestrians who clearly want to cross have priority.' },
  child_zebra: { q: 'A child is waiting at the zebra crossing near a mapped school. What should you do?', a: ['Slow early, stop before the crossing and wait until the child is safely across', 'Continue if the child has not stepped into the road', 'Overtake another vehicle at the crossing'], why: 'People who want to cross have priority at a zebra crossing. Give a child time to cross and do not pass at the crossing.' },
  rvl: { q: 'Junction without signs or lights. A car comes from your right.', a: ['The car from the right goes first', 'I go first, I am on the wider road', 'Whoever is faster'], why: 'Rechts vor links.' },
  living_exit: { q: 'You leave a play street (verkehrsberuhigter Bereich).', a: ['You give way to all other traffic', 'Right before left applies', 'You have priority'], why: '§10 StVO: leaving it, you yield to everyone.' },
  roundabout: { q: 'Entering a roundabout: what about the indicator?', a: ['No indicator entering, indicate right before the exit', 'Indicate left when entering', 'Indicate right when entering'], why: 'Only the exit is signalled.' },
  rail: { q: 'The red light at a level crossing starts flashing.', a: ['Stop before the Andreaskreuz and wait', 'Cross quickly before the barrier closes', 'Cross slowly'], why: 'A flashing red light means: stop.' },
  left: { q: 'You turn left. An oncoming car goes straight.', a: ['The oncoming car goes first', 'I turn first, I was there first', 'Whoever is faster'], why: 'Turning left: oncoming traffic has priority.' },
  right: { q: 'You turn right. A cyclist is travelling alongside you in the same direction.', a: ['Shoulder check and let the cyclist pass', 'Turn across the cyclist', 'Honk'], why: 'Yield to a cyclist travelling alongside in the same direction; take particular care for pedestrians crossing the road you enter (§9(3) StVO).' },
  limit30: { q: 'What is the speed limit in a Tempo-30 zone?', a: ['30 km/h', '50 km/h', 'Walking speed'], why: 'And junctions there are usually right before left.' },
  living: { q: 'How fast in a play street (verkehrsberuhigter Bereich)?', a: ['Walking speed (about 4-7 km/h)', '20 km/h', '30 km/h'], why: 'Walking speed!' },
  bus: { q: 'A bus is stopped at a marked stop with hazard lights on. What must you do if passing it?', a: ['Pass only at walking speed, leave enough room, and wait if needed', 'Pass at the speed limit if you stay in your lane', 'Sound the horn and pass quickly'], why: 'StVO §20(4) requires walking speed and enough distance; wait if passengers could be endangered.' },
  bus_depart: { q: 'A scheduled bus signals to leave a marked stop. What should you do?', a: ['Allow it to pull out and wait if needed', 'Accelerate so it cannot merge in front of you', 'Pass on the right without slowing'], why: 'StVO §20(5): Allow scheduled and school buses to leave marked stops; other vehicles must wait if necessary.' },
};

export const RULES = [
  ['Rechts vor Links', 'At junctions without signs or lights, traffic from the right goes first. Very common in Osnabrück\'s 30 zones (Wüste, Westerberg, Schinkel).'],
  ['STOP', 'Stop completely at the line, every time.'],
  ['Vorfahrt achten / Vorfahrtstraße', 'Triangle: give way. Yellow diamond: you are on the priority road.'],
  ['Speed', 'Towns 50, Tempo-30 zones 30, play streets walking speed, country roads 100, motorway 130 recommended.'],
  ['Distance', 'Half the speedometer in metres. Keep at least 1.5 m when overtaking cyclists in town.'],
  ['Turning right', 'Mirror, indicator, brake, shoulder check. Yield to cyclists travelling alongside in the same direction; take particular care for pedestrians crossing the road you enter and stop if needed (§9(3) StVO).'],
  ['Turning left', 'Yield to oncoming traffic. Take particular care for pedestrians crossing the road you enter and stop if needed (§9(3) StVO); keep wheels straight while waiting.'],
  ['Roundabout', 'Traffic inside has priority. Do not indicate entering; indicate right when leaving.'],
  ['Zebra crossing', 'Let pedestrians cross. No overtaking.'],
  ['Traffic lights', 'Yellow: stop if safe. Red+yellow: get ready. Green arrow sign: stop first, then you may turn right.'],
  ['Level crossing', 'Flashing red or barriers moving: stop before the Andreaskreuz.'],
  ['Buses', 'At a stop, pass a bus using hazard lights only at walking speed and with enough room (§20(4)); allow scheduled and school buses to leave marked stops, waiting if needed (§20(5)).'],
  ['Probezeit', 'First 2 years: 0.0 alcohol, stricter penalties.'],
];
