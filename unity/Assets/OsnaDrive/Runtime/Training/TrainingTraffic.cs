using UnityEngine;
using UnityEngine.Rendering;
using System.Collections.Generic;

namespace OsnaDrive
{
    internal static class ActorVisuals
    {
        static readonly Dictionary<Color, Material> materials = new Dictionary<Color,Material>();
        static readonly Dictionary<Color, Material> lamps = new Dictionary<Color,Material>();
        internal static Material Paint(Color colour)
        {
            if (materials.TryGetValue(colour,out var existing) && existing != null) return existing;
            Shader shader = Shader.Find(GraphicsSettings.currentRenderPipeline != null ? "Universal Render Pipeline/Lit" : "Standard");
            if (shader == null) shader = Shader.Find("Standard") ?? Shader.Find("Diffuse");
            var m = new Material(shader); m.color = colour;
            if (m.HasProperty("_BaseColor")) m.SetColor("_BaseColor", colour);
            if (m.HasProperty("_Smoothness")) m.SetFloat("_Smoothness",.32f);
            if (m.HasProperty("_Glossiness")) m.SetFloat("_Glossiness",.32f);
            materials[colour] = m; return m;
        }
        internal static Material Lamp(Color colour)
        {
            if(lamps.TryGetValue(colour,out var existing) && existing!=null)return existing;
            var material=new Material(Paint(colour)) { name = "Signal lens - emissive" };
            if(material.HasProperty("_EmissionColor"))
            {
                material.EnableKeyword("_EMISSION");
                material.SetColor("_EmissionColor",colour*1.6f);
            }
            if(material.HasProperty("_Smoothness"))material.SetFloat("_Smoothness",.55f);
            lamps[colour]=material;
            return material;
        }
        internal static GameObject Shape(Transform p, string name, PrimitiveType type, Vector3 pos, Vector3 size, Color colour, Quaternion? rotation = null)
        {
            var go = GameObject.CreatePrimitive(type); go.name = name;
            var c = go.GetComponent<Collider>(); if (c != null) { c.enabled = false; Object.Destroy(c); }
            go.transform.SetParent(p, false); go.transform.localPosition = pos; go.transform.localScale = size;
            go.transform.localRotation = rotation ?? Quaternion.identity;
            go.GetComponent<Renderer>().sharedMaterial = Paint(colour); return go;
        }
        internal static GameObject Box(Transform p, string n, Vector3 pos, Vector3 size, Color c) => Shape(p,n,PrimitiveType.Cube,pos,size,c);
        internal static GameObject Beam(Transform p,string name,Vector3 a,Vector3 b,float diameter,Color colour)
        {
            Vector3 diff = b - a;
            return Shape(p,name,PrimitiveType.Cylinder,(a+b)*.5f,new Vector3(diameter,diff.magnitude*.5f,diameter),colour,Quaternion.FromToRotation(Vector3.up,diff));
        }
    }

    internal enum SignalPhase { Red, RedAmber, Green, Amber }

    internal sealed class TrainingSignal
    {
        public readonly float Station, Stop;
        public readonly PilotHazard Hazard;
        public bool Active { get; private set; }
        public SignalPhase Phase { get; private set; }
        public bool Restricts => Phase == SignalPhase.Red || Phase == SignalPhase.RedAmber;
        public bool Assessed;
        private float clock;
        private bool phaseInitialized;
        private readonly Renderer[] lights = new Renderer[3];
        private readonly GameObject root;
        private static readonly Color dark = new Color(.07f,.075f,.08f);
        private static readonly Color[] colours = {new Color(1f,.025f,.025f),new Color(1f,.65f,.015f),new Color(.06f,.94f,.22f)};
        public TrainingSignal(Transform parent, TrainingRoute route, PilotHazard h)
        {
            Hazard = h;
            Station = route.Project(h.position,out _);
            float nominal = route.Project(h.stopPosition,out _);
            Stop = Mathf.Clamp(Mathf.Min(nominal,Station-1.6f),0,route.Length);
            root = new GameObject("Mapped signal · simulated phase " + h.id); root.transform.SetParent(parent,false);
            Vector3 approach = route.Forward(Station - 4f);
            Vector3 right = Vector3.Cross(Vector3.up,approach);
            root.transform.position = route.At(Station) + right * (route.WidthAt(Station)*.5f + .55f);
            root.transform.rotation = Quaternion.LookRotation(approach);
            ActorVisuals.Shape(root.transform,"Pole",PrimitiveType.Cylinder,new Vector3(0,1.52f,0),new Vector3(.11f,1.52f,.11f),new Color(.35f,.38f,.4f));
            ActorVisuals.Box(root.transform,"Signal head",new Vector3(0,2.77f,0),new Vector3(.38f,1.00f,.28f),dark);
            for(int i=0;i<3;i++)
            {
                var pos = new Vector3(0,3.10f-i*.33f,-.169f);
                lights[i] = ActorVisuals.Shape(root.transform,"Lens",PrimitiveType.Sphere,pos,new Vector3(.245f,.245f,.10f),dark).GetComponent<Renderer>();
                ActorVisuals.Box(root.transform,"Sun hood",pos + new Vector3(0,.15f,-.07f),new Vector3(.29f,.055f,.24f),dark);
            }
            Reset();
        }
        public void Reset() { clock=0; Active=false; Assessed=false; SetPhase(SignalPhase.Red); }
        public void Tick(float dt,bool near)
        {
            if (!Active && near) { Active=true; clock=0; }
            if (!Active) return;
            clock = (clock+dt)%46f;
            SetPhase(clock<24f ? SignalPhase.Red : clock<26f ? SignalPhase.RedAmber : clock<42f ? SignalPhase.Green : SignalPhase.Amber);
        }
        void SetPhase(SignalPhase phase)
        {
            if(phaseInitialized && phase==Phase)return;
            phaseInitialized=true; Phase=phase;
            // Lit daylight lenses are deliberately large enough to read from cockpit/chase camera.
            for(int i=0;i<3;i++)
            {
                bool on = i==0 && (phase==SignalPhase.Red || phase==SignalPhase.RedAmber) ||
                          i==1 && (phase==SignalPhase.Amber || phase==SignalPhase.RedAmber) ||
                          i==2 && phase==SignalPhase.Green;
                lights[i].sharedMaterial = on ? ActorVisuals.Lamp(colours[i]) : ActorVisuals.Paint(dark);
            }
        }
    }

    /// <summary>Kinematic scripted road user. Its path is explicitly simulation, not live traffic.</summary>
    public sealed class TrainingTraffic : MonoBehaviour
    {
        public bool Bicycle { get; private set; }
        public float Station { get; set; }
        public float? CycleOffset { get; set; }
        public float EndStation { get; set; }
        public float Velocity { get; set; }
        public Rigidbody Body { get; private set; }
        private readonly List<Transform> wheels = new List<Transform>();
        public static TrainingTraffic Create(Transform parent,bool bicycle,int index)
        {
            var go = new GameObject(bicycle?"Training cyclist":"Training car"); go.transform.SetParent(parent,false);
            var actor = go.AddComponent<TrainingTraffic>(); actor.Bicycle=bicycle;
            actor.Body=go.AddComponent<Rigidbody>(); actor.Body.isKinematic=true; actor.Body.useGravity=false; actor.Body.interpolation=RigidbodyInterpolation.Interpolate;
            var box=go.AddComponent<BoxCollider>(); box.size=bicycle?new Vector3(.65f,1.5f,1.75f):new Vector3(1.75f,1.35f,4.2f); box.center=Vector3.up*(bicycle ? .78f : .76f);
            if(bicycle) actor.MakeBike(); else actor.MakeCar(index);
            return actor;
        }
        internal void Pose(TrainingRoute route,bool instant=false)
        {
            Vector3 pos=route.LaneAt(Station,CycleOffset); pos.y=.045f;
            Vector3 dir=route.LaneAt(Station+1.2f,CycleOffset)-route.LaneAt(Station-1.2f,CycleOffset); dir.y=0;
            if(dir.sqrMagnitude<.001f) dir=route.Forward(Station);
            var rot=Quaternion.LookRotation(dir);
            if(instant) { Body.position=pos; Body.rotation=rot; transform.SetPositionAndRotation(pos,rot); }
            else { Body.MovePosition(pos); Body.MoveRotation(rot); }
        }
        public void Animate(float dt)
        {
            foreach(var w in wheels) w.Rotate(Vector3.right,Velocity*dt/.32f*Mathf.Rad2Deg,Space.Self);
        }
        void MakeCar(int index)
        {
            Color[] palette={new Color(.12f,.25f,.40f),new Color(.65f,.68f,.70f),new Color(.36f,.055f,.08f)};
            var body=palette[index%palette.Length]; var dark=new Color(.065f,.075f,.085f); var glass=new Color(.11f,.19f,.24f);
            var p=transform;
            ActorVisuals.Box(p,"Body",new Vector3(0,.67f,0),new Vector3(1.74f,.60f,3.93f),body);
            ActorVisuals.Box(p,"Cabin",new Vector3(0,1.13f,-.32f),new Vector3(1.55f,.5f,2.03f),body);
            ActorVisuals.Box(p,"Windscreen",new Vector3(0,1.14f,.70f),new Vector3(1.4f,.42f,.035f),glass);
            ActorVisuals.Box(p,"Rear window",new Vector3(0,1.14f,-1.34f),new Vector3(1.4f,.42f,.035f),glass);
            foreach(int s in new[]{-1,1})
            {
                ActorVisuals.Box(p,"Side glass",new Vector3(s*.787f,1.14f,-.32f),new Vector3(.035f,.43f,1.77f),glass);
                ActorVisuals.Box(p,"Mirror",new Vector3(s*.96f,1.02f,.72f),new Vector3(.23f,.16f,.24f),body);
                ActorVisuals.Box(p,"Headlight",new Vector3(s*.59f,.8f,1.985f),new Vector3(.48f,.19f,.05f),new Color(.92f,.95f,.95f));
                ActorVisuals.Box(p,"Tail light",new Vector3(s*.62f,.77f,-1.985f),new Vector3(.39f,.20f,.05f),new Color(.72f,.02f,.025f));
                foreach(int f in new[]{-1,1}) Wheel(new Vector3(s*.83f,.32f,f*1.25f),.32f,.22f,dark,false);
            }
            ActorVisuals.Box(p,"Bumper",new Vector3(0,.44f,2.02f),new Vector3(1.7f,.14f,.18f),dark);
            ActorVisuals.Box(p,"Rear bumper",new Vector3(0,.44f,-2.02f),new Vector3(1.7f,.14f,.18f),dark);
            ActorVisuals.Box(p,"Plate",new Vector3(0,.58f,-2.13f),new Vector3(.47f,.12f,.025f),Color.white);
        }
        void Wheel(Vector3 pos,float radius,float width,Color dark,bool bicycle)
        {
            Transform wheel=new GameObject("Wheel axle").transform; wheel.SetParent(transform,false); wheel.localPosition=pos; wheels.Add(wheel);
            var rotate=Quaternion.Euler(0,0,90);
            if(!bicycle) ActorVisuals.Shape(wheel,"Tyre",PrimitiveType.Cylinder,Vector3.zero,new Vector3(radius*2,width*.5f,radius*2),dark,rotate);
            else
            {
                // Thin segmented rim with visible open spokes; no solid black disc.
                for(int i=0;i<24;i++) { float a=i*Mathf.PI/12,b=(i+1)*Mathf.PI/12; Vector3 x=new Vector3(0,Mathf.Sin(a)*radius,Mathf.Cos(a)*radius),y=new Vector3(0,Mathf.Sin(b)*radius,Mathf.Cos(b)*radius); ActorVisuals.Beam(wheel,"Tyre",x,y,.047f,dark); }
                for(int i=0;i<8;i++){float a=i*Mathf.PI/4; ActorVisuals.Beam(wheel,"Spoke",Vector3.zero,new Vector3(0,Mathf.Sin(a)*radius*.95f,Mathf.Cos(a)*radius*.95f),.011f,new Color(.60f,.62f,.64f));}
            }
            ActorVisuals.Shape(wheel,"Hub",PrimitiveType.Cylinder,Vector3.zero,new Vector3(bicycle ? .07f : .41f,width*.54f,bicycle ? .07f : .41f),new Color(.56f,.59f,.62f),rotate);
        }
        void MakeBike()
        {
            var p=transform; var frame=new Color(.16f,.48f,.62f); var tyre=new Color(.025f,.028f,.03f); var metal=new Color(.40f,.43f,.45f); var jacket=new Color(.94f,.56f,.09f); var pants=new Color(.08f,.13f,.19f); var skin=new Color(.65f,.43f,.29f);
            var rear=new Vector3(0,.34f,-.56f); var front=new Vector3(0,.34f,.56f); var crank=new Vector3(0,.36f,-.08f); var seat=new Vector3(0,.88f,-.25f); var bar=new Vector3(0,.92f,.44f);
            Wheel(rear,.32f,.045f,tyre,true); Wheel(front,.32f,.045f,tyre,true);
            foreach(var line in new[]{(rear,seat),(rear,crank),(seat,crank),(seat,bar),(crank,bar),(bar,front)}) ActorVisuals.Beam(p,"Frame tube",line.Item1,line.Item2,.055f,frame);
            ActorVisuals.Beam(p,"Handlebar",bar-new Vector3(.28f,0,0),bar+new Vector3(.28f,0,0),.04f,metal);
            ActorVisuals.Box(p,"Saddle",seat+Vector3.up*.015f,new Vector3(.17f,.07f,.27f),tyre);
            ActorVisuals.Beam(p,"Rider body",seat+new Vector3(0,.06f,0),new Vector3(0,1.30f,.11f),.28f,jacket);
            ActorVisuals.Shape(p,"Rider head",PrimitiveType.Sphere,new Vector3(0,1.52f,.16f),new Vector3(.21f,.24f,.22f),skin);
            ActorVisuals.Shape(p,"Helmet",PrimitiveType.Sphere,new Vector3(0,1.60f,.16f),new Vector3(.24f,.15f,.27f),new Color(.86f,.86f,.88f));
            foreach(int s in new[]{-1,1})
            {
                var hip=seat+new Vector3(s*.09f,.07f,0); var knee=new Vector3(s*.13f,.61f,s*.12f+.07f); var pedal=new Vector3(s*.17f,.35f,s*.16f-.05f);
                ActorVisuals.Beam(p,"Upper leg",hip,knee,.11f,pants); ActorVisuals.Beam(p,"Lower leg",knee,pedal,.09f,pants);
                ActorVisuals.Box(p,"Shoe",pedal,new Vector3(.105f,.07f,.22f),tyre);
                var shoulder=new Vector3(s*.14f,1.27f,.10f); var elbow=new Vector3(s*.22f,1.05f,.28f); var hand=bar+new Vector3(s*.24f,.01f,0);
                ActorVisuals.Beam(p,"Upper arm",shoulder,elbow,.085f,jacket); ActorVisuals.Beam(p,"Forearm",elbow,hand,.067f,jacket); ActorVisuals.Shape(p,"Hand",PrimitiveType.Sphere,hand,new Vector3(.075f,.06f,.07f),skin);
            }
            ActorVisuals.Box(p,"Reflector",new Vector3(0,.8f,-.39f),new Vector3(.09f,.075f,.03f),new Color(1,.03f,.03f));
        }
    }
}
