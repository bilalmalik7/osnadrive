const DATASET_URL='https://ni-lgln-opengeodata.hub.arcgis.com/datasets/f5d8dace5aa6479f95147bee4f80a276/about';
const TILE_BASE='https://lod2.s3.eu-de.cloud-object-storage.appdomain.cloud/';
const finite3 = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

export function lod2BuildingTone(id) {
  let hash = 2166136261;
  for (const char of String(id ?? '')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return 0.9 + (hash >>> 0) / 0xffffffff * 0.1;
}

export function mercatorCameraToLocal(position, origin) {
  if (![position?.x, position?.y, position?.z, origin?.x, origin?.y, origin?.z, origin?.s].every(Number.isFinite)
      || origin.s <= 0) return null;
  return [
    (position.x - origin.x) / origin.s,
    (position.z - origin.z) / origin.s,
    (position.y - origin.y) / origin.s,
  ];
}

export function localOriginTransform(anchor, current) {
  if (![anchor?.x, anchor?.y, anchor?.s, current?.x, current?.y, current?.s].every(Number.isFinite)
      || anchor.s <= 0 || current.s <= 0) return null;
  return {
    position: [(anchor.x - current.x) / current.s, 0, (anchor.y - current.y) / current.s],
    scale: anchor.s / current.s,
  };
}

export function validateLod2Bundle(pack, routeId) {
  const source = pack?.source;
  if (pack?.schema !== 1 || pack.city !== 'osnabrueck' || pack.horizontalCrs !== 'EPSG:4326'
      || pack.sourceHorizontalCrs !== 'EPSG:25832' || pack.sourceVerticalDatum !== 'EPSG:7837 DHHN2016 normal height'
      || !Array.isArray(pack.routes) || !pack.routes.includes(routeId)
      || !/^\d{4}-\d{2}-\d{2}$/.test(pack.retrieved || '') || !Number.isFinite(Date.parse(pack.retrieved))
      || !Array.isArray(pack.buildings) || !pack.buildings.length
      || source?.name !== 'LGLN 3D-Gebäudemodell LoD2' || source.licence !== 'CC BY 4.0'
      || typeof source.attribution !== 'string' || !source.attribution.includes('Landesamt')
      || !source.attribution.includes('CC BY 4.0') || !source.attribution.includes('Daten geändert')
      || source.datasetUrl !== DATASET_URL || !Array.isArray(source.items) || !source.items.length) {
    throw new Error('Invalid LGLN LoD2 bundle or missing source provenance');
  }
  const tileIds=new Set();
  for (const item of source.items) {
    if (!/^LoD2_32_\d{3}_\d{4}_1_ni$/.test(item.id || '')
        || item.itemUrl !== `https://lod.stac.lgln.niedersachsen.de/collections/lod2/items/${item.id}`
        || item.assetUrl !== `${TILE_BASE}${item.id}.gml`
        || !/^[a-f0-9]{64}$/.test(item.sha256 || '')) {
      throw new Error('Invalid LGLN LoD2 source tile metadata');
    }
    if(tileIds.has(item.id))throw new Error('Duplicate LGLN LoD2 source tile');
    tileIds.add(item.id);
  }
  const ids = new Set();
  for (const building of pack.buildings) {
    if (typeof building.id !== 'string' || !building.id || ids.has(building.id)
        || !Number.isFinite(building.groundElevationM) || !Array.isArray(building.surfaces)
        || !building.surfaces.length || !tileIds.has(building.sourceTile)
        || (building.measuredHeightM!==null&&building.measuredHeightM!==undefined&&!Number.isFinite(building.measuredHeightM))) throw new Error('Invalid LoD2 building record');
    ids.add(building.id);
    for (const surface of building.surfaces) {
      if (!['RoofSurface', 'WallSurface'].includes(surface.type)
          || !Array.isArray(surface.coordinates) || surface.coordinates.length < 4
          || !surface.coordinates.every(p => finite3(p) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
            && p[2] >= -500 && p[2] <= 3000)) throw new Error('Invalid LoD2 building surface');
    }
  }
  return pack;
}

export function segmentOccludedByTriangles(origin, target, triangles, epsilon = 1e-5) {
  const dx = target[0] - origin[0], dy = target[1] - origin[1], dz = target[2] - origin[2];
  const minX = Math.min(origin[0], target[0]), maxX = Math.max(origin[0], target[0]);
  const minY = Math.min(origin[1], target[1]), maxY = Math.max(origin[1], target[1]);
  const minZ = Math.min(origin[2], target[2]), maxZ = Math.max(origin[2], target[2]);
  for (const [a, b, c] of triangles) {
    if (Math.max(a[0], b[0], c[0]) < minX || Math.min(a[0], b[0], c[0]) > maxX
        || Math.max(a[1], b[1], c[1]) < minY || Math.min(a[1], b[1], c[1]) > maxY
        || Math.max(a[2], b[2], c[2]) < minZ || Math.min(a[2], b[2], c[2]) > maxZ) continue;
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const determinant = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(determinant) < epsilon) continue;
    const inverse = 1 / determinant, tx = origin[0] - a[0], ty = origin[1] - a[1], tz = origin[2] - a[2];
    const u = (tx * px + ty * py + tz * pz) * inverse;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inverse;
    if (v < 0 || u + v > 1) continue;
    const distance = (e2x * qx + e2y * qy + e2z * qz) * inverse;
    if (distance > epsilon && distance < 1 - epsilon) return true;
  }
  return false;
}
