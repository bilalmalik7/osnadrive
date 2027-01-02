#!/usr/bin/env python3
"""Convert official LGLN CityGML tiles into a corridor-sized OsnaDrive mesh pack."""
import argparse
from datetime import date
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import xml.etree.ElementTree as ET

SCHEMA = 1
DATASET_URL = "https://ni-lgln-opengeodata.hub.arcgis.com/datasets/f5d8dace5aa6479f95147bee4f80a276/about"
STAC_ITEM_BASE = "https://lod.stac.lgln.niedersachsen.de/collections/lod2/items/"
ASSET_BASE = "https://lod2.s3.eu-de.cloud-object-storage.appdomain.cloud/"
LICENCE = "CC BY 4.0"
ATTRIBUTION = (
    "Quelle: Auszug aus den Geodaten des Landesamtes für Geoinformation und "
    "Landesvermessung Niedersachsen, ©{year}, CC BY 4.0, Daten geändert"
)

_A = 6378137.0
_E2 = 0.0066943799901413165
_EP2 = _E2 / (1.0 - _E2)
_K0 = 0.9996
_LON0 = math.radians(9.0)
_TILE = re.compile(r"LoD2_32_(\d{3})_(\d{4})_1_ni\.gml(?:\.gz)?$")


def local_name(tag):
    return tag.rsplit("}", 1)[-1]


def utm32_to_wgs84(easting, northing):
    """Convert EPSG:25832 coordinates to [longitude, latitude] without GIS deps."""
    x = easting - 500000.0
    m = northing / _K0
    mu = m / (_A * (1 - _E2 / 4 - 3 * _E2**2 / 64 - 5 * _E2**3 / 256))
    e1 = (1 - math.sqrt(1 - _E2)) / (1 + math.sqrt(1 - _E2))
    j1 = 3 * e1 / 2 - 27 * e1**3 / 32
    j2 = 21 * e1**2 / 16 - 55 * e1**4 / 32
    j3 = 151 * e1**3 / 96
    j4 = 1097 * e1**4 / 512
    fp = mu + j1 * math.sin(2 * mu) + j2 * math.sin(4 * mu) + j3 * math.sin(6 * mu) + j4 * math.sin(8 * mu)
    sin_fp, cos_fp = math.sin(fp), math.cos(fp)
    n1 = _A / math.sqrt(1 - _E2 * sin_fp**2)
    t1 = math.tan(fp)**2
    c1 = _EP2 * cos_fp**2
    r1 = _A * (1 - _E2) / (1 - _E2 * sin_fp**2)**1.5
    d = x / (n1 * _K0)
    lat = fp - (n1 * math.tan(fp) / r1) * (
        d**2 / 2
        - (5 + 3 * t1 + 10 * c1 - 4 * c1**2 - 9 * _EP2) * d**4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1**2 - 252 * _EP2 - 3 * c1**2) * d**6 / 720
    )
    lon = _LON0 + (
        d - (1 + 2 * t1 + c1) * d**3 / 6
        + (5 - 2 * c1 + 28 * t1 - 3 * c1**2 + 8 * _EP2 + 24 * t1**2) * d**5 / 120
    ) / cos_fp
    return [math.degrees(lon), math.degrees(lat)]


def wgs84_to_utm32(lon, lat):
    """Convert [longitude, latitude] to EPSG:25832 for corridor distance checks."""
    lon, lat = math.radians(lon), math.radians(lat)
    sin_lat, cos_lat = math.sin(lat), math.cos(lat)
    n = _A / math.sqrt(1 - _E2 * sin_lat**2)
    t = math.tan(lat)**2
    c = _EP2 * cos_lat**2
    a = cos_lat * (lon - _LON0)
    e4, e6 = _E2**2, _E2**3
    m = _A * (
        (1 - _E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * lat
        - (3 * _E2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * math.sin(2 * lat)
        + (15 * e4 / 256 + 45 * e6 / 1024) * math.sin(4 * lat)
        - 35 * e6 / 3072 * math.sin(6 * lat)
    )
    east = 500000 + _K0 * n * (
        a + (1 - t + c) * a**3 / 6
        + (5 - 18 * t + t**2 + 72 * c - 58 * _EP2) * a**5 / 120
    )
    north = _K0 * (
        m + n * math.tan(lat) * (
            a**2 / 2 + (5 - t + 9 * c + 4 * c**2) * a**4 / 24
            + (61 - 58 * t + t**2 + 600 * c - 330 * _EP2) * a**6 / 720
        )
    )
    return [east, north]


def distance_to_route(point, route):
    best = math.inf
    for a, b in zip(route, route[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        length2 = dx * dx + dy * dy
        t = 0 if not length2 else max(0, min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length2))
        best = min(best, math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy))
    return best


def parse_ring(polygon):
    exterior = next((child for child in polygon if local_name(child.tag) == "exterior"), None)
    if exterior is None:
        return []
    ring = next((node for node in exterior.iter() if local_name(node.tag) == "LinearRing"), None)
    if ring is None:
        return []
    points = []
    for node in ring.iter():
        name = local_name(node.tag)
        if name == "posList":
            values = [float(v) for v in (node.text or "").split()]
            dimension = int(node.get("srsDimension", "3"))
            if dimension != 3 or len(values) < 9 or len(values) % dimension:
                raise ValueError("CityGML surface must use three-dimensional posList coordinates")
            points.extend([values[i:i + 3] for i in range(0, len(values), dimension)])
            break
        if name == "pos":
            values = [float(v) for v in (node.text or "").split()]
            if len(values) != 3:
                raise ValueError("CityGML surface must use three-dimensional positions")
            points.append(values)
    if len(points) < 4:
        return []
    if points[0] != points[-1]:
        points.append(points[0])
    if any(not all(math.isfinite(v) for v in p) or not 100000 <= p[0] <= 900000
           or not 0 <= p[1] <= 10000000 or not -500 <= p[2] <= 3000 for p in points):
        raise ValueError("CityGML surface contains an invalid EPSG:25832 coordinate")
    return points


def _attribute(building, name):
    for node in building.iter():
        if local_name(node.tag) in ("stringAttribute", "doubleAttribute", "intAttribute", "dateAttribute") and node.get("name") == name:
            value = next((child.text for child in node if local_name(child.tag) == "value"), None)
            if value:
                return value.strip()
    return None


def parse_building(building, route_segments, corridor_m):
    licence = _attribute(building, "Lizenz") or ""
    owner = _attribute(building, "Eigentuemer") or ""
    if "CC-BY-4.0" not in licence or "Landesamt" not in owner:
        return None
    ground, surfaces = [], []
    for boundary in building.iter():
        if local_name(boundary.tag) != "boundedBy":
            continue
        surface = next((child for child in boundary if local_name(child.tag) in ("GroundSurface", "RoofSurface", "WallSurface")), None)
        if surface is None:
            continue
        kind = local_name(surface.tag)
        for polygon in surface.iter():
            if local_name(polygon.tag) != "Polygon":
                continue
            ring = parse_ring(polygon)
            if not ring:
                continue
            if kind == "GroundSurface":
                ground.extend(ring[:-1])
            else:
                points = [[*utm32_to_wgs84(p[0], p[1]), round(p[2], 3)] for p in ring]
                surfaces.append({"type": kind, "coordinates": [[round(p[0], 8), round(p[1], 8), p[2]] for p in points]})
    if not ground or not surfaces:
        return None
    source_id = building.get("{http://www.opengis.net/gml}id")
    if not source_id:
        raise ValueError("CityGML building is missing its stable gml:id")
    if min(distance_to_route(p[:2], route) for p in ground for route in route_segments) > corridor_m:
        return None
    ground_elevation = min(p[2] for p in ground)
    measured = next((node.text for node in building.iter() if local_name(node.tag) == "measuredHeight"), None)
    try:
        measured = float(measured) if measured else None
    except ValueError:
        measured = None
    if measured is not None and not math.isfinite(measured):
        measured = None
    return {
        "id": source_id,
        "groundElevationM": round(ground_elevation, 3),
        "measuredHeightM": round(measured, 3) if measured is not None else None,
        "roofType": _attribute(building, "DachtypName"),
        "surfaces": surfaces,
    }


def load_route(path):
    raw = gzip.open(path, "rt", encoding="utf-8") if str(path).endswith(".gz") else open(path, encoding="utf-8")
    with raw:
        pack = json.load(raw)
    coords = pack.get("routing", {}).get("routes", [{}])[0].get("geometry", {}).get("coordinates", [])
    if not pack.get("id") or len(coords) < 2:
        raise ValueError(f"{path}: expected an OSRM route bundle with an id")
    route = [wgs84_to_utm32(float(p[0]), float(p[1])) for p in coords]
    return pack["id"], route


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_tile(path, route_segments, corridor_m):
    match = _TILE.fullmatch(path.name)
    if not match:
        raise ValueError(f"{path.name}: expected an official LoD2 tile filename")
    opener = gzip.open if path.suffix == ".gz" else open
    buildings = []
    with opener(path, "rb") as stream:
        prefix = stream.read(65536)
        if b"<!DOCTYPE" in prefix.upper() or b"<!ENTITY" in prefix.upper():
            raise ValueError(f"{path.name}: DTD and entities are not accepted")
        stream.seek(0)
        parser = ET.iterparse(stream, events=("start", "end"))
        root = None
        has_expected_crs = False
        for event, elem in parser:
            if event == "start" and root is None:
                root = elem
                if local_name(root.tag) != "CityModel":
                    raise ValueError(f"{path.name}: expected CityGML CityModel root")
            if event == "start" and local_name(elem.tag) == "Envelope":
                crs = elem.get("srsName", "")
                if "ETRS89_UTM32" not in crs or "DE_DHHN2016_NH" not in crs:
                    raise ValueError(f"{path.name}: expected EPSG:25832 / DHHN2016 source coordinates")
                has_expected_crs = True
            if event != "end" or local_name(elem.tag) != "cityObjectMember":
                continue
            building = next((node for node in elem if local_name(node.tag) == "Building"), None)
            if building is not None:
                item = parse_building(building, route_segments, corridor_m)
                if item:
                    buildings.append(item)
            root.remove(elem)
            elem.clear()
        if not has_expected_crs:
            raise ValueError(f"{path.name}: missing CityGML source CRS")
    return buildings


def import_tiles(routes, tiles, output, retrieved, corridor_m):
    if output.exists():
        raise FileExistsError(f"Refusing to overwrite {output}")
    route_ids, segments = [], []
    for path in routes:
        route_id, route = load_route(path)
        route_ids.append(route_id)
        segments.append(route)
    buildings = {}
    source_items = []
    for tile in sorted(tiles, key=lambda p: p.name):
        tile_name = tile.name[:-3] if tile.suffix == ".gz" else tile.name
        tile_id = tile_name[:-4]
        for building in read_tile(tile, segments, corridor_m):
            building["sourceTile"] = tile_id
            buildings[building["id"]] = building
        source_items.append({
            "id": tile_id,
            "itemUrl": STAC_ITEM_BASE + tile_id,
            "assetUrl": ASSET_BASE + tile_name,
            "sha256": sha256_file(tile),
        })
    if not buildings:
        raise ValueError("No LGLN LoD2 buildings intersect the requested route corridor")
    bundle = {
        "schema": SCHEMA,
        "city": "osnabrueck",
        "horizontalCrs": "EPSG:4326",
        "sourceHorizontalCrs": "EPSG:25832",
        "sourceVerticalDatum": "EPSG:7837 DHHN2016 normal height",
        "routes": sorted(set(route_ids)),
        "corridorMeters": corridor_m,
        "retrieved": retrieved.isoformat(),
        "source": {"name": "LGLN 3D-Gebäudemodell LoD2", "licence": LICENCE,
                   "attribution": ATTRIBUTION.format(year=retrieved.year), "datasetUrl": DATASET_URL,
                   "items": source_items},
        "buildings": sorted(buildings.values(), key=lambda b: b["id"] or ""),
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(bundle, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    with output.open("xb") as target:
        if output.suffix == ".gz":
            with gzip.GzipFile(fileobj=target, mode="wb", filename="", mtime=0, compresslevel=9) as compressed:
                compressed.write(raw)
        else:
            target.write(raw)
    return len(buildings)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--route", type=Path, action="append", required=True, help="OSRM-format route pack; repeat to cover both directions")
    parser.add_argument("--tile", type=Path, action="append", required=True, help="Locally downloaded official LGLN CityGML tile; repeat as needed")
    parser.add_argument("--output", type=Path, required=True, help="New .json or deterministic .json.gz bundle path")
    parser.add_argument("--retrieved", type=date.fromisoformat, required=True, help="Date the source tiles were downloaded (YYYY-MM-DD)")
    parser.add_argument("--corridor-m", type=float, default=120, help="Maximum ground-surface distance from a route (default: 120 m)")
    args = parser.parse_args()
    if not math.isfinite(args.corridor_m) or not 1 <= args.corridor_m <= 1000:
        parser.error("--corridor-m must be between 1 and 1000 metres")
    for path in [*args.route, *args.tile]:
        if not path.is_file():
            parser.error(f"Input file does not exist: {path}")
    try:
        count = import_tiles(args.route, args.tile, args.output, args.retrieved, args.corridor_m)
    except (OSError, ValueError, ET.ParseError, json.JSONDecodeError) as exc:
        parser.exit(1, f"Import failed: {exc}\n")
    print(f"Wrote {count} LGLN LoD2 buildings to {args.output}; verify source, attribution, and visual QA before publishing.")


if __name__ == "__main__":
    main()
