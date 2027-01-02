using UnityEngine;
using System.Collections.Generic;

namespace OsnaDrive
{
    /// <summary>Metric stationing independent of node density. Only horizontal distance is used: pilot deck is flat.</summary>
    internal sealed class TrainingRoute
    {
        private readonly PilotData data;
        private readonly float[] chain;
        private readonly Dictionary<Vector2Int,List<PilotPolygon>> roadCells = new Dictionary<Vector2Int,List<PilotPolygon>>();
        private readonly Dictionary<Vector2Int,List<PilotPolygon>> cycleCells = new Dictionary<Vector2Int,List<PilotPolygon>>();
        private const float CellSize=25f;
        public float Length { get; }
        public TrainingRoute(PilotData data)
        {
            this.data = data;
            var p = data.route;
            chain = new float[p.Length];
            for (int i = 1; i < p.Length; i++) chain[i] = chain[i - 1] + HorizontalDistance(p[i - 1], p[i]);
            float total = chain[chain.Length - 1];
            Length = data.lengthMetres > 0 ? data.lengthMetres : total;
            if (total > .001f) for (int i = 1; i < chain.Length; i++) chain[i] *= Length / total;
            if(data.roads!=null) foreach(var polygon in data.roads) Index(roadCells,polygon);
            if(data.paths!=null) foreach(var polygon in data.paths) if(polygon.kind=="cycle"&&!polygon.estimated) Index(cycleCells,polygon);
        }
        public static float HorizontalDistance(Vector3 a, Vector3 b) { a.y = b.y = 0; return Vector3.Distance(a,b); }
        private int EdgeAt(float station)
        {
            int l = 0, r = chain.Length - 1;
            while (r - l > 1) { int m = (r + l) / 2; if (chain[m] <= station) l = m; else r = m; }
            return l;
        }
        public Vector3 At(float station)
        {
            station = Mathf.Clamp(station, 0, Length);
            int i = EdgeAt(station);
            return Vector3.Lerp(data.route[i], data.route[i + 1], Mathf.InverseLerp(chain[i], chain[i+1], station));
        }
        public Vector3 Forward(float station)
        {
            Vector3 d = At(station + 2.5f) - At(station - 2.5f); d.y = 0;
            return d.sqrMagnitude > .0001f ? d.normalized : Vector3.forward;
        }
        public PilotSegment SegmentAt(float station)
        {
            if (data.segments == null || data.segments.Length == 0) return null;
            int l = 0, r = data.segments.Length - 1;
            while (r > l) { int m = (l + r) / 2; if (data.segments[m].toM < station) l = m + 1; else r = m; }
            return data.segments[l];
        }
        public float WidthAt(float station) => Mathf.Max(2.5f, SegmentAt(station)?.widthM ?? 3.1f);
        public float LaneOffset(float station)
        {
            // Single lane route centrelines are not shifted; explicit multi-lane widths receive an illustrative right-lane centre.
            float Offset(float s) { var a = SegmentAt(s); return a != null && a.matched && a.laneCount >= 2 ? Mathf.Min(a.widthM * .5f - a.widthM / (2 * a.laneCount), a.widthM * .5f - 1.1f) : 0f; }
            return (Offset(station - 3) + 2 * Offset(station) + Offset(station + 3)) / 4;
        }
        public Vector3 LaneAt(float station, float? explicitOffset=null)
        {
            return At(station) + Vector3.Cross(Vector3.up, Forward(station)) * (explicitOffset ?? Mathf.Max(0,LaneOffset(station)));
        }
        public float Project(Vector3 point, out float distance, float stationHint = -1)
        {
            point.y = 0;
            float near = float.PositiveInfinity, best = 0;
            for (int i = 0; i < chain.Length - 1; i++)
            {
                if (stationHint >= 0 && (chain[i] > stationHint + 100f || chain[i + 1] < stationHint - 100f)) continue;
                Vector3 a = data.route[i], b = data.route[i + 1]; a.y = b.y = 0;
                Vector3 ab = b - a;
                if (ab.sqrMagnitude < .000001f) continue;
                float f = Mathf.Clamp01(Vector3.Dot(point - a, ab) / ab.sqrMagnitude);
                float sq = (point - a - ab * f).sqrMagnitude;
                if (sq < near) { near = sq; best = Mathf.Lerp(chain[i], chain[i+1], f); }
            }
            distance = Mathf.Sqrt(near);
            if (stationHint >= 0 && distance > 35f) return Project(point, out distance);
            return best;
        }
        private static Vector2Int Cell(Vector3 p)=>new Vector2Int(Mathf.FloorToInt(p.x/CellSize),Mathf.FloorToInt(p.z/CellSize));
        private static void Index(Dictionary<Vector2Int,List<PilotPolygon>> cells,PilotPolygon polygon)
        {
            var v=polygon.vertices; if(v==null || v.Length<3)return;
            Vector3 min=v[0],max=v[0]; foreach(var p in v){min=Vector3.Min(min,p);max=Vector3.Max(max,p);}
            var a=Cell(min);var b=Cell(max);
            for(int x=a.x;x<=b.x;x++)for(int z=a.y;z<=b.y;z++)
            {var key=new Vector2Int(x,z);if(!cells.TryGetValue(key,out var list)){list=new List<PilotPolygon>();cells[key]=list;}list.Add(polygon);}
        }
        private static bool Contains(Dictionary<Vector2Int,List<PilotPolygon>> cells,Vector3 p)
        {
            if(!cells.TryGetValue(Cell(p),out var candidates)) return false;
            foreach (var polygon in candidates)
            {
                var v = polygon.vertices;
                if (v == null || v.Length < 3) continue;
                bool inside = false;
                for (int i = 0, j = v.Length - 1; i < v.Length; j = i++)
                {
                    var a = v[i]; var b = v[j];
                    if ((a.z > p.z) != (b.z > p.z) && p.x < (b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x) inside = !inside;
                }
                if (inside) return true;
            }
            return false;
        }
        public bool CanPlaceActor(float station, float halfWidth,float? cycleOffset=null)
        {
            Vector3 p = LaneAt(station,cycleOffset), right = Vector3.Cross(Vector3.up, Forward(station));
            var cells=cycleOffset.HasValue?cycleCells:roadCells;
            return Contains(cells,p) && Contains(cells,p + right * halfWidth) && Contains(cells,p - right * halfWidth);
        }
        public bool TryCycleOffset(float start,float end,out float offset)
        {
            // Only use mapped cycle polygons if a complete candidate trajectory is contained in them.
            // Short disconnected or estimated paths never become an asserted connected cycle lane.
            for(float q=-9f;q<=9;q+=.5f)
            {
                if(Mathf.Abs(q)<1)continue; bool fits=true;
                for(float s=start;s<=end;s+=1.25f) if(!CanPlaceActor(s,.32f,q)){fits=false;break;}
                if(fits){offset=q;return true;}
            }
            offset=0;return false;
        }
    }
}
