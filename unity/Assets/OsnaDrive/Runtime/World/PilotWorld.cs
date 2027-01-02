using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace OsnaDrive
{
    /// <summary>
    /// Builds the licensed map export in metres. Polygon fill is visual only: the
    /// overlapping OSM road buffers are not individual physics colliders.
    /// </summary>
    public static class PilotWorld
    {
        const float TileSize = 180f;
        const float RoadY = .012f, CurbY = .003f, FootY = .007f, MarkY = .027f;
        const float Eps = .00001f;

        public static void Build(PilotData data)
        {
            if (data == null || data.route == null || data.route.Length < 2)
                throw new ArgumentException("World requires at least two route positions.");

            var world = new GameObject("Osnabrück — mapped scene / flat training deck").transform;
            var materials = new Materials();
            var batches = new Batches(world, materials);
            Bounds bounds = new Bounds(data.route[0], Vector3.zero);
            foreach (Vector3 p in data.route) bounds.Encapsulate(p);

            AddLayer(data.curbs, CurbY, Materials.Curb, batches, ref bounds);
            AddLayer(data.paths, FootY, Materials.Foot, batches, ref bounds, true);
            AddLayer(data.roads, RoadY, Materials.Road, batches, ref bounds);
            BuildBuildings(data.buildings, batches, ref bounds);
            BuildMarkings(data, batches);
            batches.Finish();

            // Physics intentionally flat: map elevations/curb heights and bridge
            // decks have not been independently surveyed. A single solid slab
            // avoids false wheel contacts at overlaps of individual road buffers.
            bounds.Expand(new Vector3(180, 0, 180));
            Vector3 center = bounds.center;
            var deck = new GameObject("Continuous level deck (unverified grade)");
            deck.transform.SetParent(world, false);
            var solid = deck.AddComponent<BoxCollider>();
            solid.center = new Vector3(center.x, -.25f, center.z);
            solid.size = new Vector3(Mathf.Max(40, bounds.size.x), .5f, Mathf.Max(40, bounds.size.z));

            float loX = bounds.min.x, hiX = bounds.max.x, loZ = bounds.min.z, hiZ = bounds.max.z;
            var ground = new Batch();
            ground.Polygon(new [] {
                new Vector3(loX,-.025f,loZ),new Vector3(loX,-.025f,hiZ),
                new Vector3(hiX,-.025f,hiZ),new Vector3(hiX,-.025f,loZ)
            }, Vector3.up);
            ground.Finish(world, "Neutral ground fill — not mapped land cover", materials.Get(Materials.Ground), false);
            ConfigureLighting();
            Debug.Log($"OsnaDrive city world: {batches.TriangleCount:N0} triangles in {batches.TileCount} material/cell batches; " +
                      $"skipped {batches.InvalidPolygons} degenerate or invalid surface(s). Road grade is unverified.");
        }

        static void ConfigureLighting()
        {
            Light existing = UnityEngine.Object.FindFirstObjectByType<Light>();
            if (existing == null)
            {
                var sun = new GameObject("Afternoon daylight").AddComponent<Light>();
                sun.type = LightType.Directional;
                sun.transform.rotation = Quaternion.Euler(43f, -39f, 0f);
                sun.color = new Color(1f, .94f, .83f);
                sun.intensity = 1.2f;
                sun.shadows = LightShadows.Soft;
                sun.shadowStrength = .8f;
                sun.shadowBias = .045f;
                sun.shadowNormalBias = .25f;
            }
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(.68f,.75f,.82f);
            RenderSettings.ambientEquatorColor = new Color(.44f,.47f,.49f);
            RenderSettings.ambientGroundColor = new Color(.30f,.29f,.26f);
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.ExponentialSquared;
            RenderSettings.fogColor = new Color(.68f,.75f,.82f);
            RenderSettings.fogDensity = .00135f;
            Shader skyShader = Shader.Find("Skybox/Procedural");
            if (skyShader != null)
            {
                var sky = new Material(skyShader) { name = "Neutral daylight sky" };
                sky.SetFloat("_SunSize", .025f);
                sky.SetFloat("_AtmosphereThickness", .95f);
                sky.SetColor("_SkyTint", new Color(.54f,.66f,.78f));
                sky.SetColor("_GroundColor", new Color(.49f,.50f,.46f));
                sky.SetFloat("_Exposure", 1.12f);
                RenderSettings.skybox = sky;
            }
        }

        static void AddLayer(PilotPolygon[] layer,float y,int material,Batches batches, ref Bounds bounds,bool path=false)
        {
            if (layer==null) return;
            foreach (var polygon in layer)
            {
                if (polygon==null || polygon.vertices==null || polygon.vertices.Length<3) continue;
                var vertices = new Vector3[polygon.vertices.Length];
                for(int i=0;i<vertices.Length;i++)
                {
                    Vector3 p=polygon.vertices[i]; p.y=y; vertices[i]=p; bounds.Encapsulate(p);
                }
                int key = path && string.Equals(polygon.kind,"cycle",StringComparison.OrdinalIgnoreCase) ? Materials.Cycle : material;
                batches.Add(key, vertices, Vector3.up);
            }
        }

        static void BuildBuildings(PilotBuilding[] buildings,Batches batches,ref Bounds bounds)
        {
            if (buildings==null) return;
            foreach(var building in buildings)
            {
                if(building==null) continue;
                if(building.official && building.surfaces!=null && building.surfaces.Length>0)
                {
                    var all=new List<Vector3>();
                    foreach(var s in building.surfaces)
                        if(s!=null && s.vertices != null) all.AddRange(s.vertices);
                    if(all.Count==0) continue;
                    var center=Average(all);
                    // The source exporter retains polygon winding. Derive the
                    // orientation from the roof area; reversing individual
                    // walls from a centroid would turn concave courtyard walls
                    // inside-out. Fall back to the centroid only without roofs.
                    float roofOrientation=0;
                    foreach(var s in building.surfaces)
                        if(s!=null && s.vertices!=null && s.vertices.Length>=3 &&
                           (s.kind??"").IndexOf("Roof",StringComparison.OrdinalIgnoreCase)>=0)
                            roofOrientation+=AreaNormal(s.vertices).y;
                    int variant=Variant(center,Materials.WallCount);
                    int roof=Materials.RoofBase+Variant(center+Vector3.right*13f,Materials.RoofCount);
                    foreach(var surface in building.surfaces)
                    {
                        if(surface==null || surface.vertices==null || surface.vertices.Length<3) continue;
                        var points=Clean(surface.vertices);
                        if(points.Count<3) { batches.Skip(); continue; }
                        foreach(var p in points) bounds.Encapsulate(p);
                        string kind=surface.kind??"";
                        if(kind.IndexOf("Ground",StringComparison.OrdinalIgnoreCase)>=0) continue;
                        Vector3 normal=Normal(points);
                        if(normal.sqrMagnitude<Eps) { batches.Skip(); continue; }
                        if(kind.IndexOf("Roof",StringComparison.OrdinalIgnoreCase)>=0)
                        {
                            if(normal.y<0) normal=-normal;
                            batches.Add(roof,points,normal);
                        }
                        else
                        {
                            if(Mathf.Abs(roofOrientation)>Eps)
                            {
                                if(roofOrientation<0) normal=-normal;
                            }
                            else if(Vector3.Dot(normal,Average(points)-center)<0) normal=-normal;
                            batches.Add(Materials.WallBase+variant,points,normal);
                            // Façade glazing is decorative, not a surveyed window
                            // register. Keep it inside the source wall polygon.
                            AddDecorativeWindows(points,normal,batches);
                        }
                    }
                }
                else if (building.footprint!=null && building.footprint.Length>=3)
                {
                    var footprint=Clean(building.footprint);
                    if(footprint.Count<3) { batches.Skip(); continue; }
                    var center=Average(footprint);
                    float winding=Normal(footprint).y;
                    float height=Mathf.Clamp(building.height>0f?building.height:6.5f, 2.4f, 120f);
                    int variant=Variant(center,Materials.WallCount);
                    int roof=Materials.RoofBase+Variant(center+Vector3.right*13f,Materials.RoofCount);
                    var top=new List<Vector3>();
                    foreach(Vector3 p in footprint)
                    {
                        var t=new Vector3(p.x,height,p.z); top.Add(t);
                        bounds.Encapsulate(t);
                    }
                    batches.Add(roof,top,Vector3.up);
                    for(int i=0;i<footprint.Count;i++)
                    {
                        int j=(i+1)%footprint.Count;
                        var a=footprint[i]; var b=footprint[j]; a.y=0; b.y=0;
                        if((a-b).sqrMagnitude<.0004f) continue;
                        var wall=new[] {a,b,top[j],top[i]};
                        Vector3 normal=Vector3.Cross(b-a,Vector3.up).normalized;
                        if(winding<0) normal=-normal;
                        batches.Add(Materials.WallBase+variant,wall,normal);
                        AddDecorativeWindows(wall,normal,batches);
                    }
                }
            }
        }

        static int Variant(Vector3 p,int count)
        {
            unchecked { int h=Mathf.RoundToInt(p.x)*73856093 ^ Mathf.RoundToInt(p.z)*19349663; return (h & int.MaxValue)%count; }
        }

        static void AddDecorativeWindows(IReadOnlyList<Vector3> panel,Vector3 normal,Batches batches)
        {
            // Skip sloped surfaces, narrow wall fragments, tiny buildings and
            // non-planar panels; window rows represent visual detail, not fact.
            if (Mathf.Abs(normal.y)>.12f) return;
            Vector3 horizontal=Vector3.Cross(Vector3.up,normal).normalized;
            Vector3 origin=panel[0];
            float x0=float.PositiveInfinity,x1=float.NegativeInfinity,y0=float.PositiveInfinity,y1=float.NegativeInfinity;
            var polygon=new List<Vector2>();
            foreach(var p in panel)
            {
                var rel=p-origin;
                if(Mathf.Abs(Vector3.Dot(rel,normal))>.045f) return;
                Vector2 v=new Vector2(Vector3.Dot(rel,horizontal),rel.y);
                polygon.Add(v);
                x0=Mathf.Min(x0,v.x);x1=Mathf.Max(x1,v.x);y0=Mathf.Min(y0,v.y);y1=Mathf.Max(y1,v.y);
            }
            int columns=Mathf.Clamp(Mathf.FloorToInt((x1-x0-.6f)/2.75f),0,40);
            int floors=Mathf.Clamp(Mathf.FloorToInt((y1-y0-.6f)/3.2f),0,20);
            if(columns==0 || floors==0) return;
            float dx=(x1-x0)/(columns+0.0f);
            float dy=(y1-y0)/(floors+0.0f);
            float hx=Mathf.Min(.66f,dx*.29f),hy=Mathf.Min(.78f,dy*.29f);
            for(int i=0;i<columns;i++)
            for(int j=0;j<floors;j++)
            {
                float x=x0+(i+.5f)*dx,y=y0+(j+.53f)*dy;
                float frame=.08f;
                var corners=new[]{new Vector2(x-hx-frame,y-hy-frame),new Vector2(x+hx+frame,y-hy-frame),
                  new Vector2(x+hx+frame,y+hy+frame),new Vector2(x-hx-frame,y+hy+frame)};
                bool inside=true;
                foreach(var c in corners) if(!Inside(c,polygon)){inside=false;break;}
                if(!inside) continue;
                // Prevent a rectangle across a recessed / concave façade.
                for (int c=0;c<4;c++) if(!Inside((corners[c]+corners[(c+1)%4])*.5f,polygon)){inside=false;break;}
                if(!inside || !Inside(new Vector2(x,y),polygon)) continue;
                Vector3 p=origin+horizontal*x+Vector3.up*y+normal*.013f;
                AddRect(batches,Materials.Frame,p,horizontal,Vector3.up,hx+frame,hy+frame,normal);
                AddRect(batches,Materials.Window,p+normal*.008f,horizontal,Vector3.up,hx,hy,normal);
            }
        }

        static bool Inside(Vector2 p,IReadOnlyList<Vector2> polygon)
        {
            bool inside=false;
            for(int i=0,j=polygon.Count-1;i<polygon.Count;j=i++)
            {
                Vector2 a=polygon[i],b=polygon[j];
                if((a.y>p.y)!=(b.y>p.y) &&
                   p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) inside=!inside;
            }
            return inside;
        }

        static void AddRect(Batches batches,int material,Vector3 center,Vector3 right,Vector3 up,float halfWidth,float halfHeight,Vector3 normal)
        {
            Vector3 w=right*halfWidth,h=up*halfHeight;
            batches.Add(material,new[]{center-w-h,center+w-h,center+w+h,center-w+h},normal);
        }

        static void BuildMarkings(PilotData data,Batches batches)
        {
            if(data.segments==null || data.segments.Length==0) return;
            var distances=new float[data.route.Length];
            for(int i=1;i<distances.Length;i++) distances[i]=distances[i-1]+Vector3.Distance(data.route[i-1],data.route[i]);
            float stationEnd=data.segments[data.segments.Length-1].toM;
            if(stationEnd<=0 || distances[distances.Length-1]<=0) return;
            float scale=distances[distances.Length-1]/stationEnd;
            foreach(var s in data.segments)
            {
                // Geometric evidence is lane topology, not actual paint. Do
                // not invent a separator from default road width or lane count.
                if(s==null || !s.matched || s.laneCount<=0 || s.separatorOffsets==null) continue;
                float start=s.fromM*scale,end=s.toM*scale;
                if(end-start<8) continue;
                foreach(float offset in s.separatorOffsets)
                {
                    if(float.IsNaN(offset) || float.IsInfinity(offset) || Mathf.Abs(offset)>=s.widthM*.5f-.15f) continue;
                    const float dash=2.8f, cycle=6.5f;
                    // Leave a margin at every mapped segment end. No fabricated
                    // stop bars, crosswalks, arrows or solid-line restrictions.
                    for(float d=start+2.1f;d+dash<=end-2.1f;d+=cycle)
                    {
                        Vector3 a=At(data.route,distances,d),b=At(data.route,distances,d+dash);
                        Vector3 f=(b-a).normalized;
                        if(f.sqrMagnitude<Eps) continue;
                        Vector3 r=Vector3.Cross(Vector3.up,f).normalized;
                        a+=r*offset; b+=r*offset; a.y=MarkY;b.y=MarkY;
                        const float half=.055f;
                        batches.Add(Materials.Paint,new[]{a-r*half,b-r*half,b+r*half,a+r*half},Vector3.up);
                    }
                }
            }
        }

        static Vector3 At(Vector3[] route,float[] stations,float d)
        {
            int k=Array.BinarySearch(stations,d);
            if(k>=0) return route[k];
            k=~k;
            if(k==0)return route[0];
            if(k>=route.Length)return route[route.Length-1];
            float t=Mathf.InverseLerp(stations[k-1],stations[k],d);
            return Vector3.Lerp(route[k-1],route[k],t);
        }

        static Vector3 Average(IReadOnlyList<Vector3> points)
        {
            Vector3 result=Vector3.zero; foreach(var p in points) result+=p;
            return result/Mathf.Max(1,points.Count);
        }

        static List<Vector3> Clean(IReadOnlyList<Vector3> input)
        {
            var points=new List<Vector3>();
            foreach(Vector3 p in input)
            {
                if(float.IsNaN(p.x)||float.IsNaN(p.y)||float.IsNaN(p.z)||float.IsInfinity(p.x)||float.IsInfinity(p.y)||float.IsInfinity(p.z)) continue;
                if(points.Count==0 || (points[points.Count-1]-p).sqrMagnitude>.000001f) points.Add(p);
            }
            if(points.Count>1 && (points[0]-points[points.Count-1]).sqrMagnitude<.000001f) points.RemoveAt(points.Count-1);
            // Remove collinear middle points without eliminating backtracking.
            bool changed=true;
            while(changed && points.Count>3)
            {
                changed=false;
                for(int i=0;i<points.Count;i++)
                {
                    Vector3 a=points[(i+points.Count-1)%points.Count],p=points[i],b=points[(i+1)%points.Count];
                    Vector3 x=p-a,y=b-p;
                    if(Vector3.Cross(x,y).sqrMagnitude<.00000001f*Mathf.Max(.01f,x.sqrMagnitude*y.sqrMagnitude) && Vector3.Dot(x,y)>=0)
                    {points.RemoveAt(i);changed=true;break;}
                }
            }
            return points;
        }

        static Vector3 Normal(IReadOnlyList<Vector3> points) => AreaNormal(points).normalized;

        static Vector3 AreaNormal(IReadOnlyList<Vector3> points)
        {
            // Local Newell normal keeps precision even when the map origin is
            // thousands of metres away and handles angled/vertical polygons.
            Vector3 origin=points[0],normal=Vector3.zero;
            for(int i=0;i<points.Count;i++) normal+=Vector3.Cross(points[i]-origin,points[(i+1)%points.Count]-origin);
            return normal;
        }

        static float Cross(Vector2 a,Vector2 b,Vector2 c) =>
            (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);

        static bool PointInTriangle(Vector2 p,Vector2 a,Vector2 b,Vector2 c,float winding)
        {
            return Cross(a,b,p)*winding>=-Eps && Cross(b,c,p)*winding>=-Eps && Cross(c,a,p)*winding>=-Eps;
        }

        // Ear clipping, not a triangle fan. Concave map polygons cannot be
        // safely rendered as fans. A failure is discarded rather than filled
        // by a bogus road/building face that crosses a concavity.
        static bool Triangulate(IReadOnlyList<Vector3> points,Vector3 normal,List<int> output)
        {
            if(points.Count<3 || normal.sqrMagnitude<Eps) return false;
            Vector3 u=Vector3.Cross(Mathf.Abs(normal.y)>.8f?Vector3.right:Vector3.up,normal).normalized;
            Vector3 v=Vector3.Cross(normal,u);
            Vector3 origin=points[0];
            var projected=new List<Vector2>(points.Count);
            foreach(var p in points) projected.Add(new Vector2(Vector3.Dot(p-origin,u),Vector3.Dot(p-origin,v)));
            float area=0;
            for(int i=0;i<projected.Count;i++)
            {
                var a=projected[i]; var b=projected[(i+1)%projected.Count];
                area+=a.x*b.y-b.x*a.y;
            }
            if(Mathf.Abs(area)<Eps) return false;
            float sign=area>0?1f:-1f;
            var active=new List<int>(points.Count);
            for(int i=0;i<points.Count;i++) active.Add(i);
            int limit=points.Count*points.Count+1;
            while(active.Count>3 && limit-->0)
            {
                bool removed=false;
                for(int i=0;i<active.Count;i++)
                {
                    int a=active[(i+active.Count-1)%active.Count],b=active[i],c=active[(i+1)%active.Count];
                    if(Cross(projected[a],projected[b],projected[c])*sign<=Eps) continue;
                    bool contains=false;
                    foreach(int k in active)
                        if(k!=a && k!=b && k!=c &&
                           PointInTriangle(projected[k],projected[a],projected[b],projected[c],sign))
                        {contains=true;break;}
                    if(contains) continue;
                    output.Add(a);output.Add(sign>0?b:c);output.Add(sign>0?c:b);
                    active.RemoveAt(i);removed=true;break;
                }
                if(!removed) return false;
            }
            if(active.Count!=3 || Cross(projected[active[0]],projected[active[1]],projected[active[2]])*sign<=Eps)
                return false;
            output.Add(active[0]);output.Add(sign>0?active[1]:active[2]);output.Add(sign>0?active[2]:active[1]);
            return true;
        }

        class Batch
        {
            readonly List<Vector3> vertices=new List<Vector3>();
            readonly List<Vector3> normals=new List<Vector3>();
            readonly List<Vector2> uv=new List<Vector2>();
            readonly List<int> triangles=new List<int>();
            public int TriangleCount => triangles.Count/3;

            public bool Polygon(IReadOnlyList<Vector3> raw,Vector3 normal)
            {
                var points=Clean(raw);
                var local=new List<int>();
                normal=normal.normalized;
                if(!Triangulate(points,normal,local)) return false;
                int first=vertices.Count;
                vertices.AddRange(points);
                foreach(var p in points)
                {
                    normals.Add(normal);
                    // World-space metre-scale UVs; vertical faces get masonry
                    // UVs parallel to the façade rather than ground projection.
                    if(Mathf.Abs(normal.y)>.65f) uv.Add(new Vector2(p.x,p.z));
                    else uv.Add(new Vector2(Vector3.Dot(p,Vector3.Cross(Vector3.up,normal).normalized),p.y));
                }
                foreach(int i in local) triangles.Add(first+i);
                return true;
            }

            public void Finish(Transform parent,string name,Material material,bool collision)
            {
                if(vertices.Count==0) return;
                var obj=new GameObject(name);
                obj.transform.SetParent(parent,false);
                var mesh=new Mesh {name=name, indexFormat=vertices.Count>65535?IndexFormat.UInt32:IndexFormat.UInt16};
                mesh.SetVertices(vertices);mesh.SetNormals(normals);mesh.SetUVs(0,uv);mesh.SetTriangles(triangles,0,true);
                obj.AddComponent<MeshFilter>().sharedMesh=mesh;
                var renderer=obj.AddComponent<MeshRenderer>();
                renderer.sharedMaterial=material;
                if(!collision){renderer.shadowCastingMode=ShadowCastingMode.Off;}
                if(collision)
                {
                    // Static non-convex surfaces; retain CPU data for baking.
                    var collider=obj.AddComponent<MeshCollider>();
                    collider.sharedMesh=mesh;
                }
            }
        }

        class Batches
        {
            readonly Dictionary<(int x,int z,int material),Batch> map = new Dictionary<(int,int,int),Batch>();
            readonly Transform parent;
            readonly Materials materials;
            public int InvalidPolygons {get;private set;}
            public int TriangleCount {get;private set;}
            public int TileCount => map.Count;
            public void Skip() { InvalidPolygons++; }
            public Batches(Transform parent,Materials materials){this.parent=parent;this.materials=materials;}
            public void Add(int material,IReadOnlyList<Vector3> points,Vector3 normal)
            {
                if(points==null||points.Count<3)return;
                Vector3 center=Average(points);
                var key=(Mathf.FloorToInt(center.x/TileSize),Mathf.FloorToInt(center.z/TileSize),material);
                if(!map.TryGetValue(key,out var batch)){batch=new Batch();map.Add(key,batch);}
                if(!batch.Polygon(points,normal))InvalidPolygons++;
            }
            public void Finish()
            {
                foreach(var entry in map)
                {
                    var k=entry.Key;
                    TriangleCount+=entry.Value.TriangleCount;
                    bool collision=Materials.IsBuilding(k.material);
                    entry.Value.Finish(parent,$"Tile {k.x},{k.z} · {materials.Get(k.material).name}",materials.Get(k.material),collision);
                }
            }
        }

        class Materials
        {
            public const int Road=0,Curb=1,Foot=2,Cycle=3,Paint=4,Ground=5,Window=6,Frame=7;
            public const int WallBase=10,WallCount=8,RoofBase=20,RoofCount=4;
            readonly Dictionary<int,Material> map=new Dictionary<int,Material>();
            public static bool IsBuilding(int key)=>key>=WallBase&&key<WallBase+WallCount || key>=RoofBase&&key<RoofBase+RoofCount;
            public Material Get(int key)=>map[key];

            public Materials()
            {
                map[Road]=Make("Asphalt · fine aggregate",new Color(.235f,.245f,.255f),.12f,true,1f,17);
                map[Curb]=Make("Curb outline · pale concrete",new Color(.53f,.52f,.49f),.13f,true,2f,23);
                map[Foot]=Make("Footpath · paving",new Color(.59f,.565f,.53f),.12f,true,1.3f,29);
                map[Cycle]=Make("Mapped cycle path · neutral paving",new Color(.43f,.35f,.32f),.15f,true,1.3f,31);
                map[Paint]=Make("Lane guides · inferred paint",new Color(.88f,.88f,.82f),.15f,false,1f,0);
                map[Ground]=Make("Context · neutral grass/soil fill",new Color(.43f,.46f,.33f),.08f,true,.3f,37);
                map[Window]=Make("Decorative façade glazing",new Color(.20f,.30f,.36f),.63f,false,1f,0);
                map[Frame]=Make("Decorative window frame",new Color(.68f,.68f,.65f),.16f,false,1f,0);
                Color[] walls={new Color(.76f,.72f,.64f),new Color(.74f,.68f,.57f),new Color(.67f,.55f,.45f),
                    new Color(.78f,.77f,.71f),new Color(.61f,.61f,.57f),new Color(.72f,.59f,.48f),
                    new Color(.81f,.78f,.69f),new Color(.56f,.48f,.42f)};
                for(int i=0;i<walls.Length;i++) map[WallBase+i]=Make($"Facade finish {i+1}",walls[i],.14f,true,.85f,60+i);
                Color[] roofs={new Color(.34f,.32f,.30f),new Color(.44f,.27f,.22f),new Color(.36f,.25f,.22f),new Color(.39f,.39f,.39f)};
                for(int i=0;i<roofs.Length;i++)map[RoofBase+i]=Make($"Roof finish {i+1}",roofs[i],.18f,true,1.5f,80+i);
            }

            static Material Make(string name,Color color,float smooth,bool textured,float tiling,int seed)
            {
                Shader shader=GraphicsSettings.currentRenderPipeline!=null
                    ?Shader.Find("Universal Render Pipeline/Lit"):Shader.Find("Standard");
                if(shader==null) shader=Shader.Find("Standard");
                if(shader==null) shader=Shader.Find("Universal Render Pipeline/Lit");
                if(shader==null) shader=Shader.Find("Unlit/Color");
                if(shader==null) throw new InvalidOperationException("No compatible world material shader found.");
                var mat=new Material(shader){name=name,color=color};
                if(mat.HasProperty("_BaseColor")) mat.SetColor("_BaseColor",color);
                if(mat.HasProperty("_Smoothness"))mat.SetFloat("_Smoothness",smooth);
                if(mat.HasProperty("_Glossiness"))mat.SetFloat("_Glossiness",smooth);
                if(mat.HasProperty("_Metallic")) mat.SetFloat("_Metallic",0);
                if(textured)
                {
                    var noise = new Texture2D(64,64,TextureFormat.RGBA32,true,true)
                        {name=name+" grain", wrapMode=TextureWrapMode.Repeat,filterMode=FilterMode.Trilinear,anisoLevel=4};
                    var pixels=new Color32[64*64];
                    var random=new System.Random(seed);
                    for(int i=0;i<pixels.Length;i++)
                    {
                        byte p=(byte)random.Next(207,256);
                        pixels[i]=new Color32(p,p,p,255);
                    }
                    noise.SetPixels32(pixels);noise.Apply(true,true);
                    if(mat.HasProperty("_BaseMap")){mat.SetTexture("_BaseMap",noise);mat.SetTextureScale("_BaseMap",Vector2.one*tiling);}
                    if(mat.HasProperty("_MainTex")){mat.SetTexture("_MainTex",noise);mat.SetTextureScale("_MainTex",Vector2.one*tiling);}
                }
                return mat;
            }
        }
    }
}
