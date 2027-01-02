// Explicitly fictional exam exercises over a real route. Not real-world signs.
import { angDiff } from './geo.js';
export function examModel(base){
  const m={...base,exam:true,hazards:base.hazards.map(h=>({...h})),turns:base.turns.map(t=>({...t})),limitSigns:[...base.limitSigns]};
  const candidates=[];
  for(let d=45;d<m.total-32;d+=12){
    const a=m.line.at(d-12), b=m.line.at(d+12);
    if(Math.abs(angDiff(a.brg,b.brg))>20||m.turns.some(t=>Math.abs(t.dist-d)<24)||m.hazards.some(h=>Math.abs(h.stopDist-d)<35))continue;
    candidates.push(d);
  }
  // Always include controlled practice challenges where suitable, but never confuse them with mapped signs.
  const challenge=(type,target)=>{
    const d=candidates.filter(x=>!m.hazards.some(h=>Math.abs(h.stopDist-x)<65)).sort((a,b)=>Math.abs(a-target)-Math.abs(b-target))[0];
    if(d===undefined)return;
    const at=m.line.at(d);
    const h={id:'exam-'+type,type,stopDist:d,dist:d+4,p:at.p,inBrg:at.brg,scenario:true};
    if(type==='signal')h.sig={G:14,Y:3,R:20,RY:1.5,off:22};
    m.hazards.push(h);
  };
  if(!m.hazards.some(h=>h.type==='stop'))challenge('stop',m.total*.25);
  if(!m.hazards.some(h=>h.type==='signal'||h.type==='pedsignal'))challenge('signal',m.total*.55);
  const childCrossing=m.hazards.find(h=>h.type==='zebra'&&!h.inferred&&h.stopDist>=12&&h.stopDist<m.total-6);
  if(childCrossing){childCrossing.examChild=true;childCrossing.scenario=true;}
  m.hazards.sort((a,b)=>a.stopDist-b.stopDist);
  // A simulator-only 30 km/h assessment throughout unmapped sections.
  m.segAt=d=>{const s=base.segAt(d);return s.speedMapped?s:{...s,limit:30,speedMapped:true,scenarioLimit:true};};
  m.limitAt=d=>m.segAt(d).limit;
  m.limitSigns=m.limitSigns.filter(s=>base.segAt(s.dist).speedMapped);
  if(!base.segAt(0).speedMapped)m.limitSigns.unshift({dist:0,limit:30,scenario:true});
  const eligibleHazards=m.hazards.filter(h=>!h.inferred&&['stop','signal','pedsignal','give_way','rvl','living_exit','roundabout','zebra'].includes(h.type)&&h.stopDist>=12&&h.stopDist<m.total-6);
  const eligibleTurns=m.turns.filter(t=>['left','right'].includes(t.dir)&&!t.slight&&t.dist>=12&&t.dist<m.total-6);
  m.examOpportunities=eligibleHazards.length+eligibleTurns.length;
  m.examEligible=m.total>=100&&m.examOpportunities>=2;
  m.examBlockReason=m.examEligible?null:'This route has fewer than two feasible exam checks or is too short. Choose a longer route or use driving practice.';
  return m;
}
export function examResult(score,complete){
  if(!complete)return {label:'Incomplete',pass:false};
  const critical=score.violations.some(v=>v.points>=12);
  if(!critical&&score.points>=85&&score.passed>=2)return {label:'Mock exam passed',pass:true};
  return {label:'More practice recommended',pass:false};
}
