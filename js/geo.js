// Geometry helpers. Points are [lat, lng]; distances in metres; bearings in degrees (0 = north).
export const D2R = Math.PI / 180;
const MLAT = 110574;
const mlng = lat => 111320 * Math.cos(lat * D2R);

export function hav(a, b) {
  const dLat = (b[0] - a[0]) * D2R, dLng = (b[1] - a[1]) * D2R;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * D2R) * Math.cos(b[0] * D2R) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(x));
}

export function bearing(a, b) {
  const y = Math.sin((b[1] - a[1]) * D2R) * Math.cos(b[0] * D2R);
  const x = Math.cos(a[0] * D2R) * Math.sin(b[0] * D2R) - Math.sin(a[0] * D2R) * Math.cos(b[0] * D2R) * Math.cos((b[1] - a[1]) * D2R);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}

export const angDiff = (a, b) => ((b - a + 540) % 360) - 180;
export const lerpAng = (a, b, t) => (a + angDiff(a, b) * t + 360) % 360;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// point offset in a local frame: x metres forward along brg, y metres to the right
export function local(p, brg, x, y) {
  const r = brg * D2R, s = Math.sin(r), c = Math.cos(r);
  const east = x * s + y * c, north = x * c - y * s;
  return [p[0] + north / MLAT, p[1] + east / mlng(p[0])];
}
export const move = (p, brg, d) => local(p, brg, d, 0);

// distance (m) from p to segment ab and the fraction t along ab
export function proj(p, a, b) {
  const k = mlng(p[0]);
  const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * MLAT, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * MLAT;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 ? -(ax * dx + ay * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  return { d: Math.hypot(ax + t * dx, ay + t * dy), t };
}

// GeoJSON ring ([lng,lat]) of a rectangle in the local frame of (p, brg)
export function box(p, brg, x1, x2, y1, y2) {
  return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]].map(([x, y]) => {
    const q = local(p, brg, x, y);
    return [q[1], q[0]];
  });
}

export class Line {
  constructor(coords) {
    this.c = coords;
    this.cum = [0];
    this.brg = [];
    for (let i = 1; i < coords.length; i++) {
      this.cum.push(this.cum[i - 1] + hav(coords[i - 1], coords[i]));
      this.brg.push(bearing(coords[i - 1], coords[i]));
    }
    this.brg.push(this.brg[this.brg.length - 1] || 0);
    this.total = this.cum[this.cum.length - 1];
  }
  idx(d) {
    let lo = 0, hi = this.cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= d) lo = mid; else hi = mid - 1;
    }
    return Math.max(0, lo);
  }
  at(d) {
    d = clamp(d, 0, this.total);
    const i = this.idx(d), c = this.c;
    const seg = (this.cum[i + 1] - this.cum[i]) || 1, t = clamp((d - this.cum[i]) / seg, 0, 1);
    const a = c[i], b = c[Math.min(i + 1, c.length - 1)];
    return { p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], brg: this.brg[i], i };
  }
  // along-route distance of the closest point to p, or null if farther than maxD
  project(p, maxD = Infinity) {
    let best = Infinity, at = null;
    for (let i = 1; i < this.c.length; i++) {
      const r = proj(p, this.c[i - 1], this.c[i]);
      if (r.d < best) { best = r.d; at = this.cum[i - 1] + r.t * (this.cum[i] - this.cum[i - 1]); }
    }
    return best <= maxD ? at : null;
  }
  slice(d0, d1) {
    d0 = clamp(d0, 0, this.total); d1 = clamp(d1, 0, this.total);
    const out = [this.at(d0).p];
    for (let i = this.idx(d0) + 1; i < this.c.length && this.cum[i] < d1; i++) out.push(this.c[i]);
    out.push(this.at(d1).p);
    return out;
  }
}
