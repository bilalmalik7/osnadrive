// Bare-earth data, never a verified road deck. Verify exact geometry prior to use.
export async function geometryDigest(coordinates,cryptoImpl=globalThis.crypto){
  const bytes=new ArrayBuffer(coordinates.length*16), view=new DataView(bytes);
  coordinates.forEach((p,i)=>{view.setFloat64(i*16,p[0]);view.setFloat64(i*16+8,p[1]);});
  const digest=await cryptoImpl.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function validateTerrain(profile,pack){
  const coords=pack.routing.routes[0].geometry.coordinates;
  if(profile?.schema!==1||profile.routeId!==pack.id||profile.geometrySha256Encoding!=='wgs84_lonlat_float64_be'||profile.geometrySha256!==await geometryDigest(coords)||profile.verticalCrs!=='EPSG:7837'||profile.heightUnit!=='m'||!profile.source?.attribution||!profile.source?.licence)throw Error('Terrain provenance or geometry mismatch');
  const samples=profile.samples;
  if(!Array.isArray(samples)||samples.length<2||samples.length!==profile.sampleCount||samples.some((s,i)=>!Number.isFinite(s.stationM)||s.stationM<0||(i>0&&s.stationM<=samples[i-1].stationM)||!Number.isInteger(s.segmentIndex)||s.segmentIndex<0||s.segmentIndex>=coords.length-1||!Number.isFinite(s.segmentFraction)||s.segmentFraction<0||s.segmentFraction>1||s.roadDeckVerified!==false||s.roadDeckElevationM!==null||(s.terrainElevationM!==null&&!Number.isFinite(s.terrainElevationM))))throw Error('Invalid terrain samples');
  if(samples[0].stationM!==0||Math.abs(samples.at(-1).stationM-profile.lengthM)>.1||!Number.isFinite(profile.lengthM))throw Error('Terrain station mismatch');
  return profile;
}
export async function loadTerrain(pack,{fetcher=globalThis.fetch}={}){
  if(!pack||!['neumarkt-westerberg','westerberg-neumarkt'].includes(pack.id))return null;
  try{
    const r=await fetcher('./data/osnabrueck/terrain/'+pack.id+'.json.gz',{signal:AbortSignal.timeout(6000)});
    if(!r.ok)return null;
    const bytes=new Uint8Array(await r.arrayBuffer());
    const res=bytes[0]===31&&bytes[1]===139?new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))):new Response(bytes);
    return await validateTerrain(await res.json(),pack);
  }catch(err){console.warn('Terrain profile unavailable or invalid',err);return null;}
}
export function terrainSummary(profile){
  const valid=profile.samples.filter(s=>s.terrainSampleStatus==='bilinear'&&Number.isFinite(s.terrainElevationM));
  if(!valid.length)return null;
  const heights=valid.map(s=>s.terrainElevationM);
  return {min:Math.min(...heights),max:Math.max(...heights),coverage:valid.length/profile.samples.length};
}
