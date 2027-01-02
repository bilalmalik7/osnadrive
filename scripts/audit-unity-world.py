#!/usr/bin/env python3
"""Independent numeric mirror of the world ear clipper, on actual Unity resources.

Run from anywhere: python scripts/audit-unity-world.py
Coordinates are rounded to binary32 before testing, as Unity Vector3 does;
Python math after that is double precision. This is not Unity runtime/renderer QA.
"""
import collections
import gzip
import json
from pathlib import Path
import math
import struct
import sys

EPS = 1e-5

def sub(a,b): return [x-y for x,y in zip(a,b)]
def dot(a,b): return sum(x*y for x,y in zip(a,b))
def plus(a,b): return [x+y for x,y in zip(a,b)]
def cross(a,b): return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
def mag2(a): return dot(a,a)
def norm(a):
    n=math.sqrt(mag2(a))
    return [i/n for i in a] if n else [0]*3
def f32(n): return struct.unpack('f',struct.pack('f',n))[0]
def coordinates(items): return [[f32(p[a]) for a in ('x','y','z')] for p in items]

def clean(items):
    points=[]
    for p in items:
        if all(math.isfinite(x) for x in p) and (not points or mag2(sub(points[-1],p))>1e-6):
            points.append(p)
    if len(points)>1 and mag2(sub(points[0],points[-1]))<1e-6: points.pop()
    changed=True
    while changed and len(points)>3:
        changed=False
        for i,p in enumerate(points):
            a=points[(i-1)%len(points)]; b=points[(i+1)%len(points)]
            u=sub(p,a); v=sub(b,p)
            if mag2(cross(u,v))<1e-8*max(.01,mag2(u)*mag2(v)) and dot(u,v)>=0:
                points.pop(i); changed=True; break
    return points

def side(a,b,c):
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])

def ear_clip(items):
    points=clean(items)
    if len(points)<3: return 'too-few-distinct-points'
    origin=points[0]; n=[0,0,0]
    for i,p in enumerate(points):
        n=plus(n,cross(sub(p,origin),sub(points[(i+1)%len(points)],origin)))
    n=norm(n)
    if mag2(n)<EPS: return 'zero-normal'
    u=norm(cross([1,0,0] if abs(n[1])>.8 else [0,1,0],n)); v=cross(n,u)
    projected=[(dot(sub(p,origin),u),dot(sub(p,origin),v)) for p in points]
    area=sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(projected,projected[1:]+projected[:1]))
    if abs(area)<EPS: return 'zero-area'
    sign=1 if area>0 else -1
    active=list(range(len(points)))
    while len(active)>3:
        removed=False
        for i,b in enumerate(active):
            a=active[i-1]; c=active[(i+1)%len(active)]
            if side(projected[a],projected[b],projected[c])*sign<=EPS: continue
            if any(side(projected[a],projected[b],projected[k])*sign>=-EPS
                   and side(projected[b],projected[c],projected[k])*sign>=-EPS
                   and side(projected[c],projected[a],projected[k])*sign>=-EPS
                   for k in active if k not in (a,b,c)):
                continue
            active.remove(b); removed=True; break
        if not removed: return 'no-ear'
    if side(*(projected[i] for i in active))*sign<=EPS: return 'last-degenerate-triangle'
    return 'ok'

def main():
    directory=Path(__file__).resolve().parents[1]/'unity'/'Assets'/'Resources'/'OsnaDrive'/'Pilot'
    if len(sys.argv)>1: directory=Path(sys.argv[1])
    chunks=sorted(directory.glob('pilot-*.bytes'))
    if not chunks: raise SystemExit(f'No pilot resources in {directory}')
    data=json.loads(gzip.decompress(b''.join(p.read_bytes() for p in chunks)))
    groups={k:[] for k in ('roads','curbs','paths','fallback roofs','official roofs','official walls')}
    for k in ('roads','curbs','paths'):
        groups[k]=[p['vertices'] for p in data[k]]
    for b in data['buildings']:
        if not b['official']:
            groups['fallback roofs'].append(b['footprint'])
        else:
            for s in b['surfaces']:
                kind=s['kind'].lower()
                if 'ground' in kind: continue
                groups['official roofs' if 'roof' in kind else 'official walls'].append(s['vertices'])
    bad=False
    for name,polys in groups.items():
        counts=collections.Counter(ear_clip(coordinates(p)) for p in polys)
        errors=len(polys)-counts['ok']
        print(f'{name:17s}: {counts["ok"]:5d}/{len(polys):5d} passed; {dict(counts)}')
        if errors and not name.startswith('official '): bad=True
        if name.startswith('official ') and len(polys) and errors/len(polys)>.01: bad=True
    if bad: raise SystemExit('Geometry audit threshold failed')
    print('PASS: all road, curb, path and fallback roof polygons accepted; <1% official failures.')
    print('Not a Unity renderer, physics, or editor compilation test.')

if __name__=='__main__': main()
