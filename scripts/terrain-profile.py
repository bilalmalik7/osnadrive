#!/usr/bin/env python3
"""Build a provenance-preserving *bare-earth* terrain profile from local LGLN DGM1 tiles.

Requires Python 3 and the distro's GDAL Python bindings (python3-gdal).
Never downloads data, uses remote GDAL paths, or claims a surveyed road deck.

Integration contract (schema 1):
  Source route bundle is the existing city pack (id, routing.routes[0], osm.elements).
  The profile is a separate artifact; validate routeId and geometrySha256 before use.
  geometrySha256 is SHA-256 of consecutive input [longitude, latitude] coordinates,
  writing each number as an IEEE-754 binary64 big-endian value (no separators).
  lengthM/stationM are projected horizontal distances in the stated horizontal CRS.
  Sample segmentIndex/Fraction refers to an original input geometry edge, even
  where stations are inserted. terrainElevationM is bare-earth DHHN2016 normal height
  (nullable). terrainSampleStatus is bilinear/nearest_edge/nodata/outside/overlap_conflict.
  structureSegments describes each original geometry edge; structureStatus is
  mapped_ground_candidate/structure_unverified/structure_unknown at each sample.
  terrainGradeMPerM is a nullable slope estimate of DGM ground, NOT a road grade.
  roadDeckElevationM is always null and roadDeckVerified is always false until
  a separate, independently verified road-deck dataset exists. Do not feed this
  profile into the driving scene as a verified road mesh.
  Provenance is operator-declared where source metadata is absent; the tool never
  validates the licence, certifies height accuracy or verifies data against a survey.
"""
from __future__ import annotations

import argparse
import gzip
import datetime as dt
import hashlib
import json
import math
from pathlib import Path
import sys
import struct
from urllib.parse import urlparse
import xml.etree.ElementTree as ET

from osgeo import gdal, osr

gdal.UseExceptions()
osr.UseExceptions()

HORIZONTAL_EPSG = 25832
VERTICAL_EPSG = 7837  # DHHN2016 normal height
SCHEMA = 1
MAX_SAMPLES = 50_000


def crs(epsg: int):
    s = osr.SpatialReference()
    s.ImportFromEPSG(epsg)
    s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return s


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def distance(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1])


class Tile:
    """Strictly local, metre-valued projected GeoTIFF. No implicit vertical conversion."""

    def __init__(self, path: Path):
        path = path.resolve(strict=True)
        if not path.is_file() or path.suffix.lower() not in (".tif", ".tiff"):
            raise ValueError(f"Expected a local GeoTIFF: {path}")
        self.path = path
        self.ds = gdal.OpenEx(str(path), gdal.OF_RASTER | gdal.OF_READONLY, allowed_drivers=["GTiff"])
        if self.ds is None or self.ds.RasterCount != 1:
            raise ValueError(f"{path.name}: expected a single-band elevation GeoTIFF")
        ref = self.ds.GetSpatialRef()
        if ref is None:
            raise ValueError(f"{path.name}: missing CRS")
        if ref.IsCompound():
            vertical = ref.GetAuthorityCode("VERT_CS") or ref.GetAuthorityCode("VERTCRS")
            vertical_name = ref.GetAttrValue("VERT_CS")
            if vertical != str(VERTICAL_EPSG):
                raise ValueError(f"{path.name}: compound CRS vertical component {vertical or vertical_name!r} is not EPSG:{VERTICAL_EPSG} (DHHN2016)")
        self.vertical_in_crs = bool(ref.IsCompound())
        horizontal = ref.Clone()
        horizontal.StripVertical()
        horizontal.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        if not horizontal.IsSame(crs(HORIZONTAL_EPSG)):
            raise ValueError(f"{path.name}: expected ETRS89 / UTM 32N (EPSG:{HORIZONTAL_EPSG})")
        self.gt = self.ds.GetGeoTransform(can_return_null=True)
        if self.gt is None:
            raise ValueError(f"{path.name}: missing georeferenced pixel transform")
        self.inv_gt = gdal.InvGeoTransform(self.gt)
        if self.inv_gt is None:
            raise ValueError(f"{path.name}: noninvertible pixel transform")
        self.band = self.ds.GetRasterBand(1)
        unit = (self.band.GetUnitType() or "").strip().lower()
        if unit not in ("", "m", "meter", "meters", "metre", "metres"):
            raise ValueError(f"{path.name}: elevation band unit {unit!r} is not metres")
        self.unit_in_metadata = bool(unit)
        self.nodata = self.band.GetNoDataValue()
        self.scale = self.band.GetScale()
        self.offset = self.band.GetOffset()
        self.scale = 1.0 if self.scale is None else float(self.scale)
        self.offset = 0.0 if self.offset is None else float(self.offset)
        if not math.isfinite(self.scale) or self.scale <= 0 or not math.isfinite(self.offset):
            raise ValueError(f"{path.name}: invalid height scale or offset")
        self.mask = self.band.GetMaskBand()
        self.width = self.ds.RasterXSize
        self.height = self.ds.RasterYSize
        self.publisher_metadata = self._metadata_sidecar()

    def _metadata_sidecar(self):
        """Read an associated local LGLN tile XML (publisher metadata, not a survey)."""
        path = self.path.with_suffix(".xml")
        if not path.is_file():
            return None
        if path.stat().st_size > 1_000_000:
            raise ValueError(f"{path.name}: oversized publisher metadata")
        root = ET.parse(path).getroot()
        if root.tag != "metadaten" or root.findtext("KACHELNAME") != self.path.stem:
            raise ValueError(f"{path.name}: publisher tile identifier mismatch")
        if (root.findtext("KOORDINATENREFERENZSYSTEM_LAGE") != "ETRS89_UTM32"
                or root.findtext("KOORDINATENREFERENZSYSTEM_HOEHE") != "DE_DHHN2016_NH"):
            raise ValueError(f"{path.name}: publisher CRS/datum mismatch")
        date = root.findtext("AKTUALITAET")
        dt.date.fromisoformat(date)
        accuracy = float(root.findtext("GENAUIGKEIT"))
        if not math.isfinite(accuracy) or accuracy < 0:
            raise ValueError(f"{path.name}: invalid publisher accuracy")
        return {"file": path.name, "sha256": sha256_file(path), "acquisitionDate": date,
                "reportedAccuracyM": accuracy, "lot": root.findtext("LOS"),
                "horizontalReference": root.findtext("KOORDINATENREFERENZSYSTEM_LAGE"),
                "verticalReference": root.findtext("KOORDINATENREFERENZSYSTEM_HOEHE"),
                "heightAnomalyModel": root.findtext("HOEHENANOMALIE")}

    def metadata(self):
        return {
            "file": self.path.name,
            "sha256": sha256_file(self.path),
            "horizontalCrs": f"EPSG:{HORIZONTAL_EPSG}",
            "verticalDatumEvidence": "embedded_crs" if self.vertical_in_crs else ("publisher_sidecar" if self.publisher_metadata else "operator_declared"),
            "publisherMetadata": self.publisher_metadata,
            "heightUnitEvidence": "embedded_band_unit" if self.unit_in_metadata else "operator_declared",
            "pixelSizeM": [round(math.hypot(self.gt[1], self.gt[4]), 8), round(math.hypot(self.gt[2], self.gt[5]), 8)],
            "widthPx": self.width,
            "heightPx": self.height,
        }

    def _value(self, col, row):
        if not 0 <= col < self.width or not 0 <= row < self.height:
            return None
        if not self.mask.ReadAsArray(col, row, 1, 1)[0, 0]:
            return None
        raw = float(self.band.ReadAsArray(col, row, 1, 1)[0, 0])
        if not math.isfinite(raw) or (self.nodata is not None and raw == self.nodata):
            return None
        value = raw * self.scale + self.offset
        return value if math.isfinite(value) else None

    def sample(self, x, y):
        col, row = gdal.ApplyGeoTransform(self.inv_gt, x, y)
        if not 0 <= col < self.width or not 0 <= row < self.height:
            return None, "outside"
        # GDAL geotransforms address cell corners; interpolate around cell centres.
        u, v = col - 0.5, row - 0.5
        i, j = math.floor(u), math.floor(v)
        du, dv = u - i, v - j
        cells = [(i, j, (1 - du) * (1 - dv)), (i + 1, j, du * (1 - dv)),
                 (i, j + 1, (1 - du) * dv), (i + 1, j + 1, du * dv)]
        active = [(a, b, weight) for a, b, weight in cells if weight > 1e-10]
        # At a tile border there may be no complete interpolation neighbourhood.
        # Nearest cell is allowed only at borders, not through an internal mask/no-data gap.
        total = 0.0
        weights = 0.0
        needs_edge_fallback = False
        for a, b, weight in active:
            if not (0 <= a < self.width and 0 <= b < self.height):
                needs_edge_fallback = True
                continue
            value = self._value(a, b)
            if value is None:
                return None, "nodata"
            total += weight * value
            weights += weight
        if not needs_edge_fallback and weights > 0:
            return total / weights, "bilinear"
        nearest = self._value(math.floor(col), math.floor(row))
        return (nearest, "nearest_edge") if nearest is not None else (None, "nodata")


def sample_tiles(tiles, x, y, overlap_tolerance_m=0.1):
    hits, failures = [], set()
    for tile in tiles:
        z, method = tile.sample(x, y)
        if z is None:
            failures.add(method)
        else:
            hits.append((z, method, tile.path.name))
    if not hits:
        return None, "nodata" if "nodata" in failures else "outside", []
    # Contradictory overlapping rasters are a quality problem, not an invitation to average.
    if max(h[0] for h in hits) - min(h[0] for h in hits) > overlap_tolerance_m:
        return None, "overlap_conflict", [h[2] for h in hits]
    hits.sort(key=lambda hit: (hit[1] != "bilinear", hit[2]))
    return hits[0][0], hits[0][1], [h[2] for h in hits]


def get_coordinates(pack):
    try:
        coordinates = pack["routing"]["routes"][0]["geometry"]["coordinates"]
    except (IndexError, KeyError, TypeError) as exc:
        raise ValueError("Expected OSRM-format bundle routing.routes[0].geometry.coordinates") from exc
    if not isinstance(coordinates, list) or not 2 <= len(coordinates) <= MAX_SAMPLES:
        raise ValueError("Route must contain at least two geometry vertices")
    result = []
    for p in coordinates:
        if (not isinstance(p, list) or len(p) != 2 or
                not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in p)
                or not -180 <= p[0] <= 180 or not -90 <= p[1] <= 90):
            raise ValueError("Expected finite WGS84 [lon,lat] positions")
        result.append((float(p[0]), float(p[1])))
    return result


def annotation_nodes(pack, coordinate_count):
    """Only trust annotation node order if each leg can be joined and count matches geometry."""
    legs = pack["routing"]["routes"][0].get("legs", [])
    result = []
    for leg in legs:
        ids = leg.get("annotation", {}).get("nodes")
        if not isinstance(ids, list) or len(ids) < 2:
            return None
        if result:
            if result[-1] != str(ids[0]):
                return None
            result.extend(str(n) for n in ids[1:])
        else:
            result = [str(n) for n in ids]
    return result if len(result) == coordinate_count else None


def structure_reasons(tags):
    def asserted(key):
        return str(tags.get(key, "")).lower() not in ("", "no", "false", "0")
    reasons = [k for k in ("bridge", "tunnel", "covered", "embankment", "cutting", "ford") if asserted(k)]
    if asserted("layer"):
        # A nonzero or ambiguous layer is not proof of ground-level travel.
        try:
            if float(tags["layer"]) != 0:
                reasons.append("nonzero_layer")
        except (ValueError, TypeError):
            reasons.append("unknown_layer")
    if asserted("level"):
        try:
            if float(tags["level"]) != 0:
                reasons.append("nonzero_level")
        except (ValueError, TypeError):
            reasons.append("unknown_level")
    if tags.get("location") in ("underground", "elevated", "overground", "underwater", "roof"):
        reasons.append("non_ground_location")
    return reasons


def classify_segments(pack, coords, projected, forward):
    """Only exact adjacent route/OSM node and geometry matches can establish structure evidence.

    'mapped_ground_candidate' is absence of structure tags, not surveyed grade/deck verification.
    """
    default = {"status": "structure_unknown", "wayIds": [], "reasons": ["no_exact_annotation_way_match"]}
    result = [dict(default) for _ in range(len(coords) - 1)]
    ids = annotation_nodes(pack, len(coords))
    if ids is None:
        return result
    by_pair = {}
    for way in pack.get("osm", {}).get("elements", []):
        if way.get("type") != "way" or not way.get("tags", {}).get("highway"):
            continue
        nodes, geom = way.get("nodes"), way.get("geometry")
        if not isinstance(nodes, list) or not isinstance(geom, list) or len(nodes) != len(geom):
            continue
        for i in range(len(nodes) - 1):
            try:
                points = [forward.TransformPoint(float(geom[k]["lon"]), float(geom[k]["lat"]))[:2] for k in (i, i + 1)]
            except (TypeError, ValueError, KeyError, RuntimeError):
                continue
            if any(not all(math.isfinite(x) for x in point) for point in points):
                continue
            pair = (str(nodes[i]), str(nodes[i + 1]))
            by_pair.setdefault(pair, []).append((way, points))
            by_pair.setdefault(pair[::-1], []).append((way, points[::-1]))
    for i, pair in enumerate(zip(ids, ids[1:])):
        matched = [(way, points) for way, points in by_pair.get(pair, [])
                   if distance(projected[i], points[0]) <= 3 and distance(projected[i + 1], points[1]) <= 3]
        if not matched:
            continue
        reasons = sorted(set(r for way, _ in matched for r in structure_reasons(way["tags"])))
        result[i] = {
            "status": "structure_unverified" if reasons else "mapped_ground_candidate",
            "wayIds": sorted(set(str(way.get("id")) for way, _ in matched)),
            "reasons": reasons,
        }
    return result


def make_stations(projected, spacing):
    edge_lengths = [distance(a, b) for a, b in zip(projected, projected[1:])]
    length = sum(d for d in edge_lengths if d > 1e-6)
    if not 1e-6 < length <= 12050:
        raise ValueError("Expected route length within reference-city limit (0–12050 m)")
    # Each nondegenerate source vertex is retained; per-edge subinterval <= spacing.
    out = []
    station = 0.0
    final_edge = max(i for i, d in enumerate(edge_lengths) if d > 1e-6)
    for i, (a, b) in enumerate(zip(projected, projected[1:])):
        d = edge_lengths[i]
        if d <= 1e-6:
            continue
        divisions = max(1, math.ceil(d / spacing))
        for n in range(divisions + 1):
            # Shared interior vertices belong to the outgoing edge (structure changes are conservative below).
            if n == divisions and i != final_edge:
                continue
            fraction = n / divisions
            out.append((station + d * fraction, i, fraction,
                        a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction))
            if len(out) > MAX_SAMPLES:
                raise ValueError("Too many terrain profile stations")
        station += d
    return out, length


def validate_provenance(source_url, retrieved, attribution, licence, vertical_datum, height_unit):
    if urlparse(source_url).scheme != "https" or not urlparse(source_url).netloc:
        raise ValueError("A valid HTTPS source URL is required (it is recorded only; never accessed)")
    dt.date.fromisoformat(retrieved)
    if not attribution.strip() or not licence.strip():
        raise ValueError("Dataset attribution and licence are required")
    if vertical_datum != "DHHN2016" or height_unit != "m":
        raise ValueError("Expected explicit DHHN2016 normal heights in metres; no vertical conversion is attempted")


def build_profile(pack, tiles, *, spacing=5.0, source_url, retrieved, attribution,
                  licence, vertical_datum, height_unit):
    validate_provenance(source_url, retrieved, attribution, licence, vertical_datum, height_unit)
    if not math.isfinite(spacing) or not 0.5 <= spacing <= 20:
        raise ValueError("Spacing must be 0.5–20 m")
    if not tiles:
        raise ValueError("At least one authorized local DGM1 tile is required")
    names = [tile.path.name for tile in tiles]
    if len(set(names)) != len(names):
        raise ValueError("Each raster needs a unique filename for unambiguous provenance")
    if not isinstance(pack.get("id"), str) or not pack["id"].strip():
        raise ValueError("Expected a nonempty route bundle id")
    coords = get_coordinates(pack)
    forward = osr.CoordinateTransformation(crs(4326), crs(HORIZONTAL_EPSG))
    inverse = osr.CoordinateTransformation(crs(HORIZONTAL_EPSG), crs(4326))
    projected = [forward.TransformPoint(lon, lat)[:2] for lon, lat in coords]
    if any(not all(math.isfinite(v) for v in point) for point in projected):
        raise ValueError("Route coordinate transform did not produce finite metric coordinates")
    segments = classify_segments(pack, coords, projected, forward)
    positions, length = make_stations(projected, spacing)
    samples = []
    for station, i, frac, x, y in positions:
        z, method, tiles_used = sample_tiles(tiles, x, y)
        lon, lat = inverse.TransformPoint(x, y)[:2]
        segment = segments[i]
        # A boundary station cannot prove the deck of either adjoining edge.
        edge_neighbours = [segment["status"]]
        if frac == 0 and i > 0:
            edge_neighbours.append(segments[i - 1]["status"])
        if frac == 1 and i + 1 < len(segments):
            edge_neighbours.append(segments[i + 1]["status"])
        if "structure_unverified" in edge_neighbours:
            structure = "structure_unverified"
        elif "structure_unknown" in edge_neighbours:
            structure = "structure_unknown"
        else:
            structure = "mapped_ground_candidate"
        sample = {
            "stationM": round(station, 4), "segmentIndex": i, "segmentFraction": round(frac, 8),
            "lon": round(lon, 9), "lat": round(lat, 9), "utmEastM": round(x, 3), "utmNorthM": round(y, 3),
            "terrainElevationM": None if z is None else round(z, 4),
            "terrainSampleStatus": method, "sourceTiles": tiles_used,
            "structureStatus": structure,
            "roadDeckElevationM": None,
            "roadDeckVerified": False,
            "terrainGradeMPerM": None,
        }
        if samples:
            prev = samples[-1]
            ds = sample["stationM"] - prev["stationM"]
            # Use bare-earth grade only between ground-candidate samples and no masked gap.
            # Do not publish it as road-grade evidence.
            if (z is not None and prev["terrainElevationM"] is not None and ds > 0
                    and structure == prev["structureStatus"] == "mapped_ground_candidate"
                    and method == prev["terrainSampleStatus"] == "bilinear"):
                sample["terrainGradeMPerM"] = round((sample["terrainElevationM"] - prev["terrainElevationM"]) / ds, 6)
        samples.append(sample)
    valid = sum(s["terrainElevationM"] is not None for s in samples)
    return {
        "schema": SCHEMA, "routeId": pack.get("id"),
        "geometrySha256": hashlib.sha256(b"".join(struct.pack(">dd", lon, lat) for lon, lat in coords)).hexdigest(),
        "geometrySha256Encoding": "wgs84_lonlat_float64_be",
        "horizontalCrs": "EPSG:25832", "coordinateInputCrs": "EPSG:4326",
        "verticalCrs": "EPSG:7837", "verticalDatum": "DHHN2016 normal height",
        "heightUnit": "m", "distanceMethod": "ETRS89_UTM32N_horizontal_stationing",
        "source": {"name": "LGLN DGM1 (operator-declared source)", "url": source_url,
                   "retrieved": retrieved, "licence": licence, "attribution": attribution,
                   "files": [tile.metadata() for tile in tiles]},
        "lengthM": round(length, 4), "maxStationSpacingM": spacing,
        "sampleCount": len(samples), "terrainValidSamples": valid,
        "terrainSampleCoverage": round(valid / len(samples), 6),
        "roadDeckVerifiedSamples": 0,
        "roadDeckCoverage": 0,
        "structureSegments": segments,
        "samples": samples,
        "limitations": [
            "Bare-earth DGM elevation is not a surveyed road surface. Road-deck fields are intentionally null.",
            "OSM structure tags and exact node matches flag structures; missing tags do not establish ground-level travel.",
            "Grade is terrain-only; it is computed only between successive valid bilinear ground-candidate stations. Unsampled gaps between stations are not checked.",
            "DHHN2016 is read from compound CRS or matching publisher sidecar when present; otherwise it is explicitly operator-declared, never inferred from WGS84.",
            "No conversion to ellipsoidal elevation, bridge/tunnel heights, or calibrated driving physics is attempted.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--route", required=True, type=Path, help="Local city route bundle JSON")
    parser.add_argument("--dgm", required=True, action="append", type=Path, help="Local authorized DGM1 GeoTIFF; repeat for multiple tiles")
    parser.add_argument("--output", required=True, type=Path, help="New terrain-profile JSON or deterministic .json.gz (must not already exist)")
    parser.add_argument("--source-url", required=True)
    parser.add_argument("--retrieved", required=True, help="Date source files were retrieved (YYYY-MM-DD)")
    parser.add_argument("--attribution", required=True, help="Exact attribution supplied by the data distributor")
    parser.add_argument("--licence", required=True, help="Licence verified by operator")
    parser.add_argument("--vertical-datum", required=True, choices=["DHHN2016"])
    parser.add_argument("--height-unit", required=True, choices=["m"])
    parser.add_argument("--spacing", type=float, default=5.0, help="Maximum station spacing, 0.5–20 m (default 5)")
    args = parser.parse_args()
    try:
        if args.output.exists() or args.output.resolve() == args.route.resolve():
            raise ValueError("Output must be a new separate file")
        opener = gzip.open if args.route.suffix == ".gz" else open
        with opener(args.route, "rt", encoding="utf-8") as f:
            pack = json.load(f)
        tiles = [Tile(path) for path in args.dgm]
        profile = build_profile(pack, tiles, spacing=args.spacing, source_url=args.source_url,
                                retrieved=args.retrieved, attribution=args.attribution,
                                licence=args.licence, vertical_datum=args.vertical_datum, height_unit=args.height_unit)
        raw = (json.dumps(profile, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
        with args.output.open("xb") as f:
            if args.output.suffix == ".gz":
                with gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0) as writer:
                    writer.write(raw)
            else:
                f.write(raw)
        print(f"Generated {args.output}: {profile['terrainValidSamples']}/{profile['sampleCount']} bare-earth terrain samples; 0 surveyed road-deck samples.")
        return 0
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, ET.ParseError) as exc:
        print(f"Terrain profile not generated: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
