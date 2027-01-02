using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace OsnaDrive
{
    /// <summary>Original, unbranded procedural hatchback; no downloaded car model or paid asset.</summary>
    internal sealed class VehicleAppearance
    {
        readonly Transform root;
        readonly Material paint, black, rubber, glass, alloy, white, plate, bumper, cabinTrim;
        readonly Material tail, brake, reverse, indicatorLeft, indicatorRight;
        readonly List<GameObject> windows = new List<GameObject>();
        readonly List<GameObject> interior = new List<GameObject>();

        internal VehicleAppearance(Transform parent)
        {
            root = new GameObject("Vehicle exterior and interior").transform;
            root.SetParent(parent, false);
            paint = Mat("Atlantic blue metallic", new Color(.075f,.23f,.38f),.68f,.65f);
            black = Mat("Satin black", new Color(.035f,.04f,.045f),.12f,.37f);
            bumper = Mat("Lower bumper", new Color(.045f,.055f,.065f),.08f,.23f);
            rubber = Mat("Tire rubber", new Color(.028f,.028f,.028f),0,.19f);
            glass = Mat("Reflective tinted glass", new Color(.085f,.13f,.17f),.5f,.9f);
            alloy = Mat("Brushed alloy", new Color(.57f,.60f,.63f),.77f,.54f);
            white = Mat("Headlamp lens", new Color(.80f,.89f,.96f),.15f,.83f);
            tail = Mat("Rear lens", new Color(.49f,.048f,.025f),.2f,.58f);
            brake = Mat("Brake lamps",new Color(.47f,.025f,.012f),.12f,.67f);
            reverse = Mat("Reverse lamps",new Color(.55f,.60f,.65f),.12f,.66f);
            plate = Mat("Neutral plate",new Color(.82f,.83f,.77f),.05f,.38f);
            indicatorLeft = Mat("Amber left", new Color(.66f,.29f,.015f),.15f,.64f);
            indicatorRight = Mat("Amber right", new Color(.66f,.29f,.015f),.15f,.64f);
            cabinTrim = Mat("Charcoal fabric and dashboard",new Color(.09f,.10f,.12f),.05f,.18f);
            MakeBody(); MakeCabin(); MakeDetails(); MakeInterior();
        }

        static Material Mat(string name, Color color, float metallic, float smooth)
        {
            var shader = GraphicsSettings.currentRenderPipeline != null ? Shader.Find("Universal Render Pipeline/Lit") : Shader.Find("Standard");
            if (shader == null) shader = Shader.Find("Standard") ?? Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Diffuse");
            var m = new Material(shader) {name = name, color = color};
            if (m.HasProperty("_BaseColor")) m.SetColor("_BaseColor",color);
            if (m.HasProperty("_Metallic")) m.SetFloat("_Metallic",metallic);
            if (m.HasProperty("_Smoothness")) m.SetFloat("_Smoothness",smooth);
            if (m.HasProperty("_Glossiness")) m.SetFloat("_Glossiness",smooth);
            return m;
        }

        // Ring coordinates: z, half width, underbody, shoulder height, side bottom height.
        static Vector3[] BodyRing(float z,float w,float y0,float y1,float sideBottom)
        {
            return new[] {new Vector3(-w*.74f,y0,z),new Vector3(w*.74f,y0,z),new Vector3(w*.98f,sideBottom,z),
                new Vector3(w,y1-.15f,z),new Vector3(w*.89f,y1-.035f,z),new Vector3(w*.70f,y1,z),
                new Vector3(-w*.70f,y1,z),new Vector3(-w*.89f,y1-.035f,z),new Vector3(-w,y1-.15f,z),new Vector3(-w*.98f,sideBottom,z)};
        }
        void MakeBody()
        {
            var rings = new[] {BodyRing(-2.10f,.75f,.39f,.79f,.39f),BodyRing(-1.91f,.85f,.28f,.89f,.30f),
                BodyRing(-1.65f,.88f,.27f,.92f,.42f),BodyRing(-1.47f,.89f,.27f,.93f,.59f),
                BodyRing(-1.32f,.89f,.27f,.94f,.65f),BodyRing(-1.17f,.89f,.27f,.95f,.59f),
                BodyRing(-.95f,.875f,.27f,.96f,.37f),BodyRing(-.75f,.86f,.275f,.96f,.30f),
                BodyRing(.75f,.86f,.275f,.94f,.30f),BodyRing(.95f,.88f,.27f,.925f,.37f),
                BodyRing(1.17f,.89f,.27f,.91f,.59f),BodyRing(1.32f,.89f,.27f,.90f,.65f),
                BodyRing(1.47f,.89f,.27f,.89f,.59f),BodyRing(1.65f,.87f,.27f,.86f,.42f),
                BodyRing(1.92f,.83f,.30f,.82f,.33f),BodyRing(2.10f,.72f,.40f,.72f,.40f)};
            MeshObject("Curved steel body including wheel arch geometry",Loft(rings),paint,root);
            Cube("Front lower intake",root,bumper,new Vector3(0,.42f,2.073f),new Vector3(1.28f,.16f,.12f));
            Cube("Rear diffuser",root,bumper,new Vector3(0,.39f,-2.085f),new Vector3(1.38f,.135f,.14f));
            Cube("Left sill",root,bumper,new Vector3(-.84f,.30f,0),new Vector3(.085f,.115f,1.67f));
            Cube("Right sill",root,bumper,new Vector3(.84f,.30f,0),new Vector3(.085f,.115f,1.67f));
        }
        void MakeCabin()
        {
            // Exterior window panels are hidden in cockpit, keeping the driver's outward view clear.
            var rearLowerL = new Vector3(-.72f,.94f,-1.62f); var rearLowerR = new Vector3(.72f,.94f,-1.62f);
            var rearTopL = new Vector3(-.60f,1.49f,-.86f); var rearTopR = new Vector3(.60f,1.49f,-.86f);
            var frontTopL = new Vector3(-.60f,1.49f,.28f); var frontTopR = new Vector3(.60f,1.49f,.28f);
            var frontLowerL = new Vector3(-.77f,.94f,1.01f); var frontLowerR = new Vector3(.77f,.94f,1.01f);
            Window("Rear glass", rearLowerR,rearLowerL,rearTopL,rearTopR);
            Window("Windscreen",frontLowerL,frontLowerR,frontTopR,frontTopL);
            Window("Left side glass",rearLowerL,frontLowerL,frontTopL,rearTopL);
            Window("Right side glass",frontLowerR,rearLowerR,rearTopR,frontTopR);
            // Slim visible A/B/C pillars make cockpit visibility more realistic.
            Beam("A pillar left",frontLowerL,frontTopL,.064f,paint);
            Beam("A pillar right",frontLowerR,frontTopR,.064f,paint);
            Beam("C pillar left",rearLowerL,rearTopL,.088f,paint);
            Beam("C pillar right",rearLowerR,rearTopR,.088f,paint);
            foreach(float side in new[]{-1f,1f})
            {
                Beam("B-pillar",new Vector3(side*.76f,.95f,-.36f),new Vector3(side*.62f,1.49f,-.37f),.065f,black);
                Beam("Upper window trim",new Vector3(side*.61f,1.475f,-.86f),new Vector3(side*.61f,1.475f,.28f),.044f,paint);
                Beam("Lower window trim",new Vector3(side*.76f,.953f,-1.60f),new Vector3(side*.78f,.957f,.99f),.037f,black);
            }
            var roofRings=new[]{RoofRing(-.94f,.59f,1.435f,1.48f),RoofRing(-.78f,.635f,1.45f,1.535f),
                RoofRing(.16f,.635f,1.45f,1.535f),RoofRing(.35f,.59f,1.435f,1.48f)};
            MeshObject("Sculpted roof",Loft(roofRings),paint,root);
        }
        static Vector3[] RoofRing(float z,float width,float bottom,float top)
        {
            float middle=Mathf.Lerp(bottom,top,.60f);
            return new[]{new Vector3(-width*.94f,bottom,z),new Vector3(width*.94f,bottom,z),new Vector3(width,middle,z),
                new Vector3(width*.84f,top,z),new Vector3(-width*.84f,top,z),new Vector3(-width,middle,z)};
        }
        void MakeDetails()
        {
            // A pair of modelled horizontal bumper grilles, small lamps and side mirrors.
            Cube("Upper grille",root,black,new Vector3(0,.627f,2.089f),new Vector3(.94f,.16f,.065f));
            for(int i=0;i<4;i++) Cube("Grille slat",root,alloy,new Vector3(0,.58f+i*.03f,2.126f),new Vector3(.93f,.012f,.02f));
            Cube("Front registration plate",root,plate,new Vector3(0,.405f,2.144f),new Vector3(.515f,.114f,.02f));
            Cube("Rear registration plate",root,plate,new Vector3(0,.59f,-2.115f),new Vector3(.515f,.114f,.024f));
            foreach(float side in new[]{-1f,1f})
            {
                Cube("LED headlamp",root,white,new Vector3(side*.62f,.70f,2.052f),new Vector3(.40f,.115f,.17f),Quaternion.Euler(0,side*10f,0));
                Cube("Front turn signal",root,side<0?indicatorLeft:indicatorRight,new Vector3(side*.77f,.69f,2.031f),new Vector3(.105f,.09f,.17f));
                Cube("Tail lens",root,tail,new Vector3(side*.67f,.77f,-2.045f),new Vector3(.35f,.17f,.13f));
                Cube("Brake strip",root,brake,new Vector3(side*.67f,.80f,-2.115f),new Vector3(.29f,.042f,.025f));
                Cube("Rear indicator",root,side<0?indicatorLeft:indicatorRight,new Vector3(side*.70f,.738f,-2.118f),new Vector3(.20f,.044f,.022f));
                Cube("Reverse strip",root,reverse,new Vector3(side*.49f,.738f,-2.114f),new Vector3(.11f,.044f,.024f));
                // The wing mirrors use distinct inward-facing silver surfaces (not a fabricated reflection image).
                Cube("Mirror mount",root,black,new Vector3(side*.866f,1.03f,.67f),new Vector3(.20f,.063f,.10f));
                Cube("Mirror housing",root,paint,new Vector3(side*.995f,1.08f,.67f),new Vector3(.24f,.13f,.16f));
                Cube("Mirror glass",root,alloy,new Vector3(side*.995f,1.08f,.583f),new Vector3(.194f,.095f,.014f));
                Cube("Door handle",root,black,new Vector3(side*.878f,.86f,.14f),new Vector3(.018f,.04f,.15f));
                Cube("Rear door handle",root,black,new Vector3(side*.878f,.86f,-.73f),new Vector3(.018f,.04f,.15f));
                // Fine panel gap, not an exaggerated outline.
                Cube("Door seam",root,black,new Vector3(side*.869f,.68f,-.36f),new Vector3(.006f,.34f,.012f));
            }
            Cube("High-mounted brake lamp",root,brake,new Vector3(0,1.455f,-.905f),new Vector3(.45f,.035f,.035f));
        }
        void MakeInterior()
        {
            // A dashboard is built beneath the windscreen; no full-screen ornament obstructs the road.
            interior.Add(Cube("Dashboard",root,cabinTrim,new Vector3(0,1.015f,.58f),new Vector3(1.35f,.17f,.57f)));
            interior.Add(Cube("Instrument binnacle",root,black,new Vector3(-.38f,1.13f,.51f),new Vector3(.37f,.09f,.16f)));
            var steering = new GameObject("Steering wheel"); steering.transform.SetParent(root,false);
            steering.transform.localPosition = new Vector3(-.37f,1.073f,.32f); steering.transform.localRotation = Quaternion.Euler(19f,0,0);
            interior.Add(steering);
            // Tire ring mesh with a hole for the wheel's rim (a torus avoids blocking driver's view).
            var torus = Torus(.143f,.019f,28,8);
            MeshObject("Steering rim",torus,black,steering.transform);
            Cube("Steering centre",steering.transform,cabinTrim,Vector3.zero,new Vector3(.12f,.085f,.045f));
            Cube("Steering spoke",steering.transform,alloy,Vector3.zero,new Vector3(.26f,.026f,.027f));
            foreach(float side in new[]{-1f,1f})
            {
                interior.Add(Cube("Front seat",root,cabinTrim,new Vector3(side*.37f,.74f,-.24f),new Vector3(.45f,.14f,.57f)));
                interior.Add(Cube("Seat back",root,cabinTrim,new Vector3(side*.37f,1.04f,-.50f),new Vector3(.44f,.56f,.13f),Quaternion.Euler(10f,0,0)));
            }
        }
        internal Transform MakeWheel(int i)
        {
            var obj = new GameObject("Rolling visual wheel " + i); obj.transform.SetParent(root,false);
            var tireProfile = new[]{new Vector2(-.112f,.20f),new Vector2(-.115f,.262f),new Vector2(-.095f,.30f),new Vector2(-.068f,.31f),
                new Vector2(.068f,.31f),new Vector2(.095f,.30f),new Vector2(.115f,.262f),new Vector2(.112f,.20f)};
            MeshObject("Round tire",Lathe(tireProfile,40),rubber,obj.transform);
            MeshObject("Alloy rim",Lathe(new[]{new Vector2(-.118f,.196f),new Vector2(-.10f,.207f),new Vector2(.10f,.207f),new Vector2(.118f,.196f)},32),alloy,obj.transform);
            // Add inset dark discs and silver spokes on both sides, rotating with physics pose.
            foreach(float side in new[]{-1f,1f})
            {
                MeshObject("Hub inset",Lathe(new[]{new Vector2(side*.119f,.171f),new Vector2(side*.121f,.171f)},32),black,obj.transform);
                for(int s=0;s<5;s++)
                {
                    var a=s*72f*Mathf.Deg2Rad;
                    Cube("Alloy spoke",obj.transform,alloy,new Vector3(side*.125f,Mathf.Cos(a)*.10f,Mathf.Sin(a)*.10f),new Vector3(.022f,.151f,.034f),Quaternion.Euler(s*72f,0,0));
                }
                MeshObject("Hub cap",Lathe(new[]{new Vector2(side*.126f,.057f),new Vector2(side*.14f,.049f)},24),alloy,obj.transform);
            }
            return obj.transform;
        }
        internal void SetCockpit(bool active)
        {
            foreach(var g in windows) g.SetActive(!active);
        }
        internal void SetLights(bool braking,int indicator,bool blink,bool reversing)
        {
            Emission(brake,braking,new Color(1f,.045f,.015f)*1.8f);
            Emission(reverse,reversing,new Color(.90f,.95f,1f)*.8f);
            Emission(indicatorLeft,blink && indicator == -1,new Color(1f,.37f,.01f)*1.6f);
            Emission(indicatorRight,blink && indicator == 1,new Color(1f,.37f,.01f)*1.6f);
        }
        static void Emission(Material m,bool active,Color color)
        {
            if(!m.HasProperty("_EmissionColor")) return;
            if(active) m.EnableKeyword("_EMISSION"); else m.DisableKeyword("_EMISSION");
            m.SetColor("_EmissionColor", active ? color : Color.black);
        }
        void Window(string name,Vector3 a,Vector3 b,Vector3 c,Vector3 d)
        {
            // Both sides use distinct vertices to avoid cancelling normals.
            var mesh = new Mesh { name=name, vertices=new[]{a,b,c,d,a,d,c,b}, triangles=new[]{0,1,2,0,2,3,4,5,6,4,6,7} };
            mesh.RecalculateNormals(); mesh.RecalculateBounds();
            windows.Add(MeshObject(name,mesh,glass,root));
        }
        void Beam(string name,Vector3 start,Vector3 end,float thickness,Material material)
        {
            Cube(name,root,material,(start+end)*.5f,new Vector3(thickness,Vector3.Distance(start,end),thickness),Quaternion.FromToRotation(Vector3.up,end-start));
        }
        static GameObject Cube(string name,Transform parent,Material material,Vector3 localPos,Vector3 localScale,Quaternion? localRotation=null)
        {
            var go=GameObject.CreatePrimitive(PrimitiveType.Cube); go.name=name;
            var c=go.GetComponent<Collider>(); if(c != null) {c.enabled=false; Object.Destroy(c);}
            go.transform.SetParent(parent,false); go.transform.localPosition=localPos; go.transform.localScale=localScale;
            go.transform.localRotation=localRotation??Quaternion.identity; go.GetComponent<MeshRenderer>().sharedMaterial=material; return go;
        }
        static GameObject MeshObject(string name,Mesh mesh,Material mat,Transform parent)
        {
            var go=new GameObject(name,typeof(MeshFilter),typeof(MeshRenderer)); go.transform.SetParent(parent,false);
            go.GetComponent<MeshFilter>().sharedMesh=mesh; go.GetComponent<MeshRenderer>().sharedMaterial=mat; return go;
        }
        static Mesh Loft(Vector3[][] rings)
        {
            int n=rings[0].Length; var v=new List<Vector3>(); var t=new List<int>();
            foreach(var r in rings) v.AddRange(r);
            for(int j=0;j<rings.Length-1;j++) for(int k=0;k<n;k++)
            {int a=j*n+k,b=j*n+(k+1)%n,c=b+n,d=a+n; t.AddRange(new[]{a,b,c,a,c,d});}
            for(int k=1;k<n-1;k++) {t.AddRange(new[]{0,k+1,k}); int last=(rings.Length-1)*n; t.AddRange(new[]{last,last+k,last+k+1});}
            var mesh=new Mesh(); mesh.SetVertices(v);mesh.SetTriangles(t,0);mesh.RecalculateNormals();mesh.RecalculateBounds();return mesh;
        }
        static Mesh Lathe(Vector2[] profile,int n)
        {
            var rings=new Vector3[profile.Length][];
            // Loft expects rings increasing in extrusion direction. Sort profiles only if supplied in reverse.
            if(profile[0].x>profile[profile.Length-1].x) System.Array.Reverse(profile);
            for(int j=0;j<profile.Length;j++) {rings[j]=new Vector3[n]; for(int i=0;i<n;i++) {float a=i*2*Mathf.PI/n;rings[j][i]=new Vector3(profile[j].x,Mathf.Cos(a)*profile[j].y,Mathf.Sin(a)*profile[j].y);}}
            return Loft(rings);
        }
        static Mesh Torus(float major,float minor,int n,int m)
        {
            var v=new List<Vector3>();var t=new List<int>();
            for(int i=0;i<n;i++) for(int j=0;j<m;j++) {float a=2*Mathf.PI*i/n,b=2*Mathf.PI*j/m,r=major+minor*Mathf.Cos(b);v.Add(new Vector3(r*Mathf.Cos(a),r*Mathf.Sin(a),minor*Mathf.Sin(b)));}
            for(int i=0;i<n;i++) for(int j=0;j<m;j++) {int a=i*m+j,b=((i+1)%n)*m+j,c=((i+1)%n)*m+(j+1)%m,d=i*m+(j+1)%m;t.AddRange(new[]{a,b,c,a,c,d});}
            var mesh=new Mesh();mesh.SetVertices(v);mesh.SetTriangles(t,0);mesh.RecalculateNormals();mesh.RecalculateBounds();return mesh;
        }
    }
}
