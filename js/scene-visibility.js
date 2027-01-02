// Screen-space gate: never pause for a target covered by known UI panels.
// This does not claim WebGL depth/occlusion visibility.
export function sceneTargetVisible(point,width,height,obstructions=[]){
  if(!Number.isFinite(point?.x)||!Number.isFinite(point?.y)||!Number.isFinite(width)||!Number.isFinite(height))return false;
  // Includes marker ring, connector and label above the target.
  const target={left:point.x-68,right:point.x+68,top:point.y-70,bottom:point.y+22};
  const limit=width>900?width-Math.min(420,width*.35+25):width-12;
  const bottom=width>900?height-120:height*.55;
  if(target.left<12||target.right>limit||target.top<12||target.bottom>bottom)return false;
  return !obstructions.some(r=>target.left<r.right&&target.right>r.left&&target.top<r.bottom&&target.bottom>r.top);
}

export function routeOverlayVisible(camera){
  return camera!=='driver';
}
