using UnityEngine;
using System.Collections.Generic;
using System.Linq;

namespace OsnaDrive
{
    /// <summary>Repeatable practice scenario; scoring is coaching, not official driving-test assessment.</summary>
    public sealed class PilotTraining : MonoBehaviour
    {
        private PilotData data;
        private LearnerVehicle learner;
        private TrainingRoute route;
        private readonly List<TrainingSignal> signals = new List<TrainingSignal>();
        private readonly List<TrafficPlan> plans = new List<TrafficPlan>();
        private readonly List<TrainingTraffic> actors = new List<TrainingTraffic>();
        private readonly HashSet<int> countedCollisions = new HashSet<int>();
        private Transform trafficRoot;
        private float station, farthest, offset, previousFront, speedTimer, speedClearTimer, sessionTime;
        private bool paused, completed, speedingCounted;
        private int score=100, redViolations, speedViolations, actorCollisions, observedStops;
        private string feedback="Drive to the first traffic light.", stopFeedback="";
        private float feedbackTimer, stoppedTime;
        private TrainingSignal stoppingFor;
        private GUIStyle title, heading, body, muted, number, instruction, footer, small;
        private Texture2D pixel;

        private sealed class TrafficPlan { public float start,end; public float? cycleOffset; public bool bicycle, spawned; }

        public static PilotTraining Create(PilotData data,LearnerVehicle car)
        {
            var go=new GameObject("OsnaDrive · driving practice");
            var t=go.AddComponent<PilotTraining>(); t.data=data; t.learner=car; t.Initialize(); return t;
        }
        private void Initialize()
        {
            route=new TrainingRoute(data);
            trafficRoot=new GameObject("Illustrative traffic · not live").transform; trafficRoot.SetParent(transform,false);
            var signalRoot=new GameObject("Mapped traffic signal positions").transform; signalRoot.SetParent(transform,false);
            if(data.hazards!=null) foreach(var h in data.hazards)
            {
                // A pedestrian-only signal is not proof of a vehicle signal. Don't invent its legal effect.
                if(h.mapped && h.kind=="signal") signals.Add(new TrainingSignal(signalRoot,route,h));
            }
            signals.Sort((a,b)=>a.Station.CompareTo(b.Station));
            // Cyclist visibly approaches selected mapped signal along the route, rather than a quiz describing a non-existent cyclist.
            float lastBike=-1000;
            foreach(var s in signals)
            {
                float start=s.Stop-27;
                if(start<14 || start-lastBike<1000)continue;
                float end=Mathf.Min(route.Length,s.Stop+18f);
                if(route.TryCycleOffset(start,end,out float cycleOffset)) plans.Add(new TrafficPlan{start=start,end=end,cycleOffset=cycleOffset,bicycle=true});
                else if(ValidateSpawn(start,true)) plans.Add(new TrafficPlan{start=start,end=route.Length,bicycle=true});
                else continue;
                lastBike=start;
            }
            // Use mapped multi-lane roads for initial vehicle insertion; each car then follows the known route corridor.
            // The first narrow route is one forward lane, not opposing lanes. Place one forward car if the sampled road supports its body.
            // This produces visible moving traffic in the opening scene without inventing oncoming lane direction.
            float lastCar=-480;
            if(ValidateSpawn(65,false) && plans.All(x=>Mathf.Abs(x.start-65)>15)) {plans.Add(new TrafficPlan{start=65,end=route.Length}); lastCar=65;}
            for(float q=40;q<route.Length-55;q+=15)
            {
                var p=route.SegmentAt(q);
                if(p==null || !p.matched || p.laneCount<2 || p.widthM<5.6f || q-lastCar<480 || !ValidateSpawn(q,false)) continue;
                if(plans.Any(x=>Mathf.Abs(x.start-q)<33)) continue;
                plans.Add(new TrafficPlan{start=q,end=route.Length,bicycle=false}); lastCar=q;
            }
            plans.Sort((a,b)=>a.start.CompareTo(b.start));
            var sensor=learner.gameObject.AddComponent<TrainingCollisionSensor>(); sensor.Training=this;
            ResetPractice();
        }
        private bool ValidateSpawn(float start,bool bicycle)
        {
            var s=route.SegmentAt(start);
            if(s==null || !s.matched) return false;
            for(float ahead=-1.5f;ahead<=12;ahead+=3f) if(!route.CanPlaceActor(start+ahead,bicycle ? .36f : .98f)) return false;
            return true;
        }
        private void ResetPractice()
        {
            if(paused) TogglePause();
            foreach(var a in actors) { if(a!=null) {a.gameObject.SetActive(false); Destroy(a.gameObject);} }
            actors.Clear(); countedCollisions.Clear();
            foreach(var p in plans)p.spawned=false;
            foreach(var s in signals)s.Reset();
            Vector3 f=data.startForward; f.y=0; if(f.sqrMagnitude<.01f) f=route.Forward(0);
            learner.InputEnabled=true; learner.ResetPose(data.startPosition,Quaternion.LookRotation(f));
            station=route.Project(data.startPosition,out offset); farthest=station;
            previousFront=route.Project(data.startPosition+f.normalized*2f,out _,station);
            completed=false; score=100; redViolations=speedViolations=actorCollisions=observedStops=0;
            speedTimer=speedClearTimer=sessionTime=stoppedTime=0; speedingCounted=false; stoppingFor=null;
            feedback="Drive to the first traffic light."; stopFeedback=""; feedbackTimer=5;
        }
        void Update()
        {
            if(Input.GetKeyDown(KeyCode.R)){ResetPractice();return;}
            if(Input.GetKeyDown(KeyCode.P) || Input.GetKeyDown(KeyCode.Escape))TogglePause();
        }
        private void TogglePause()
        {
            paused=!paused; Time.timeScale=paused?0:1; learner.InputEnabled=!paused && !completed;
        }
        private void OnDestroy() { if(paused)Time.timeScale=1; }
        void FixedUpdate()
        {
            if(paused || completed) return;
            float dt=Time.fixedDeltaTime; sessionTime+=dt;
            station=route.Project(learner.transform.position,out offset,station);
            bool nearRoute=offset<route.WidthAt(station)*.5f+2.25f;
            if(nearRoute)farthest=Mathf.Max(farthest,station);
            foreach(var sig in signals) sig.Tick(dt,nearRoute && Mathf.Abs(sig.Stop-station)<95 || actors.Any(a=>Mathf.Abs(a.Station-sig.Stop)<95));
            SpawnTraffic(nearRoute); MoveTraffic(dt,nearRoute);
            if(feedbackTimer>0)feedbackTimer-=dt;
            EvaluateSpeed(dt,nearRoute); EvaluateSignals(dt,nearRoute);
            // Ending requires the player to reach the final corridor and come to a stop, not merely glance near an intersecting route segment.
            if(nearRoute && station>route.Length-12 && farthest>route.Length-12 && learner.SpeedKmh<2.5f && learner.IsGrounded)
            { completed=true; learner.InputEnabled=false; feedback="Practice route complete."; }
        }
        private void SpawnTraffic(bool nearRoute)
        {
            if(!nearRoute) return;
            foreach(var p in plans)
            {
                if(p.spawned || station<p.start-(p.start<80?74:52))continue;
                if(station>p.start-10) {p.spawned=true;continue;} // no sudden spawn just ahead of a moving learner
                if(actors.Any(a=>Mathf.Abs(a.Station-p.start)<15)) continue;
                var actor=TrainingTraffic.Create(trafficRoot,p.bicycle,actors.Count); actor.Station=p.start; actor.EndStation=p.end; actor.CycleOffset=p.cycleOffset;
                actor.Velocity=p.bicycle?3.5f:6f;actor.Pose(route,true);actors.Add(actor);p.spawned=true;
            }
        }
        private void MoveTraffic(float dt,bool nearRoute)
        {
            for(int i=actors.Count-1;i>=0;i--)
            {
                var a=actors[i];
                // Remove only after finishing, or when far ahead and never within the visible learner corridor.
                if((a.Station>=a.EndStation-.5f && Mathf.Abs(a.Station-station)>35f) || (a.Station>station+240 && TrainingRoute.HorizontalDistance(a.transform.position,learner.transform.position)>160f))
                { actors.RemoveAt(i);a.gameObject.SetActive(false);Destroy(a.gameObject);continue; }
                var segment=route.SegmentAt(a.Station);
                float limit=segment==null?30:Mathf.Max(10f,segment.limitKmh);
                float target=Mathf.Min(a.Bicycle?4.8f:10.0f,limit/3.6f);
                // Restrict on uncertain geometry without creating an invisible barrier for the learner.
                if(a.Station>a.EndStation-12f) target=Mathf.Min(target,Mathf.Sqrt(2*2f*Mathf.Max(0,a.EndStation-a.Station-.2f)));
                float half=a.Bicycle ? .9f : 2.1f;
                foreach(var signal in signals)
                {
                    float gap=signal.Stop-a.Station-half;
                    if(gap>=-.15f && gap<70 && (signal.Restricts || (signal.Phase==SignalPhase.Amber && gap>a.Velocity*.9f+2)))
                        target=Mathf.Min(target,Mathf.Sqrt(2*2.7f*Mathf.Max(0,gap-.8f)));
                }
                foreach(var b in actors)
                {
                    if(a==b || b.Station<=a.Station || a.CycleOffset.HasValue!=b.CycleOffset.HasValue)continue;
                    float gap=b.Station-a.Station-half-(b.Bicycle ? .9f : 2.1f);
                    target=Mathf.Min(target,Mathf.Max(0,(gap-2f)*.7f));
                }
                if(nearRoute && station>a.Station && !a.CycleOffset.HasValue)
                {
                    float gap=station-a.Station-half-2f;
                    target=Mathf.Min(target,Mathf.Max(0,(gap-2.5f)*.7f));
                }
                a.Velocity=Mathf.MoveTowards(a.Velocity,target,(target<a.Velocity?4.3f:1.55f)*dt);
                float next=Mathf.Min(a.EndStation,a.Station+a.Velocity*dt);
                // Prevent a scripted actor steering off mapped road. Fail gracefully rather than walk through a building.
                if(!route.CanPlaceActor(Mathf.Min(next+1f,a.EndStation),a.Bicycle ? .36f : .95f,a.CycleOffset)) a.Velocity=0;
                else a.Station=next;
                a.Pose(route);a.Animate(dt);
            }
        }
        private void EvaluateSpeed(float dt,bool near)
        {
            var seg=route.SegmentAt(station);
            if(!near || !learner.IsGrounded || seg==null || !seg.matched || !seg.speedMapped || seg.limitKmh<=0) {speedTimer=0;speedClearTimer=0;return;}
            // Small tolerance and sustained time avoid single-frame speed spike penalties near changing limits.
            if(learner.SpeedKmh>seg.limitKmh+3)
            {
                speedTimer+=dt;speedClearTimer=0;
                if(speedTimer>=2f && !speedingCounted) {speedingCounted=true;speedViolations++;Deduct(5,"Ease off — sustained speed above mapped limit.");}
            }
            else {speedTimer=0; if(learner.SpeedKmh<seg.limitKmh+1 && (speedClearTimer+=dt)>1.5f) speedingCounted=false;}
        }
        private void EvaluateSignals(float dt,bool near)
        {
            float front=route.Project(learner.transform.position+learner.transform.forward*2f,out float frontOffset,station);
            if(!near || frontOffset>route.WidthAt(station)*.5f+2f) {previousFront=front;stoppingFor=null;stoppedTime=0;return;}
            bool forward=Vector3.Dot(learner.transform.forward,route.Forward(station))>.3f;
            foreach(var sig in signals)
            {
                if(!sig.Active || sig.Assessed || !forward)continue;
                if(previousFront<sig.Stop && front>=sig.Stop && front-previousFront<10)
                {
                    sig.Assessed=true;
                    if(sig.Restricts){redViolations++;Deduct(20,"Red signal crossed — stop before the signal next time.");}
                    else if(sig.Phase==SignalPhase.Green){feedback="Signal passed. Keep checking traffic.";feedbackTimer=3;}
                }
            }
            var next=NextSignal();
            if(next!=null && next.Restricts && next.Stop-front>=0 && next.Stop-front<8 && learner.SpeedKmh<1 && learner.IsGrounded)
            {
                if(stoppingFor!=next){stoppingFor=next;stoppedTime=0;}
                if(stoppedTime<1f && (stoppedTime+=dt)>=1f){observedStops++;stopFeedback="Controlled stop observed";}
            }
            else { if(next!=stoppingFor) {stoppingFor=null;stoppedTime=0;stopFeedback="";} }
            previousFront=front;
        }
        internal void TrafficContact(TrainingTraffic actor,float relativeSpeed)
        {
            if(actor==null || paused || completed || relativeSpeed<.7f || !countedCollisions.Add(actor.GetInstanceID()))return;
            actorCollisions++;Deduct(25,actor.Bicycle?"Cyclist contact — leave extra room and brake early.":"Traffic contact — increase your following distance.");
        }
        private void Deduct(int n,string message){score=Mathf.Max(0,score-n);feedback=message;feedbackTimer=6;}
        private TrainingSignal NextSignal()=>signals.FirstOrDefault(x=>!x.Assessed && x.Stop>=station-1f);
        private string Navigation()
        {
            if(offset>route.WidthAt(station)*.5f+2.25f)return "Return to the route corridor";
            if(route.Length-station<28)return "Slow down and stop near the destination";
            var now=route.SegmentAt(station);
            for(float d=12;d<55;d+=4)
            {
                float angle=Vector3.SignedAngle(route.Forward(station),route.Forward(station+d),Vector3.up);
                if(Mathf.Abs(angle)>40)return $"{(angle>0?"Right":"Left")} bend in {Mathf.RoundToInt(d)} m";
            }
            return "Continue on "+(string.IsNullOrWhiteSpace(now?.name)?"the route":now.name);
        }
        private void Styles()
        {
            if(pixel==null){pixel=new Texture2D(1,1);pixel.SetPixel(0,0,Color.white);pixel.Apply();}
            if(title!=null)return;
            GUIStyle Make(int font,Color c,FontStyle f=FontStyle.Normal,TextAnchor a=TextAnchor.MiddleLeft) => new GUIStyle(GUI.skin.label){fontSize=font,fontStyle=f,alignment=a,normal={textColor=c},wordWrap=true};
            title=Make(18,new Color(.87f,.95f,1f),FontStyle.Bold);heading=Make(14,new Color(.62f,.78f,.86f),FontStyle.Bold);
            body=Make(16,Color.white);muted=Make(13,new Color(.72f,.81f,.86f));number=Make(42,Color.white,FontStyle.Bold);
            instruction=Make(19,Color.white,FontStyle.Bold,TextAnchor.MiddleCenter);footer=Make(11,new Color(.77f,.84f,.87f));small=Make(13,Color.white,FontStyle.Bold,TextAnchor.MiddleCenter);
        }
        private void Fill(Rect r,Color c){var prev=GUI.color;GUI.color=c;GUI.DrawTexture(r,pixel);GUI.color=prev;}
        private void DrawLine(Vector2 a,Vector2 b,Color c,float width=2)
        {
            var previous=GUI.matrix;var d=b-a;GUIUtility.RotateAroundPivot(Mathf.Atan2(d.y,d.x)*Mathf.Rad2Deg,a); Fill(new Rect(a.x,a.y-width*.5f,d.magnitude,width),c);GUI.matrix=previous;
        }
        private void OnGUI()
        {
            if(learner==null || route==null)return; Styles();
            float scale=Mathf.Clamp(Mathf.Min(Screen.width/1250f,Screen.height/780f),.65f,1.35f);
            var old=GUI.matrix;GUI.matrix=Matrix4x4.TRS(Vector3.zero,Quaternion.identity,new Vector3(scale,scale,1));
            float w=Screen.width/scale,h=Screen.height/scale;
            var panel=new Color(.025f,.075f,.105f,.9f);var subtle=new Color(.12f,.18f,.22f,.95f);var aqua=new Color(.21f,.76f,.87f);
            Fill(new Rect(16,16,226,194),panel);Fill(new Rect(16,16,226,3),aqua);
            GUI.Label(new Rect(29,25,200,25),"OSNADRIVE  /  PRACTICE",title);
            GUI.Label(new Rect(29,57,120,54),Mathf.RoundToInt(learner.SpeedKmh).ToString(),number);GUI.Label(new Rect(120,79,100,24),"km/h",muted);
            var seg=route.SegmentAt(station);
            GUI.Label(new Rect(29,118,200,20),seg!=null && seg.speedMapped?$"Mapped limit: {seg.limitKmh:0} km/h":"Speed limit not verified",heading);
            GUI.Label(new Rect(29,141,200,20),learner.IsGrounded?"Wheel contact":"Wheels off deck",muted);
            GUI.Label(new Rect(29,162,200,20),learner.Indicator<0?"◀ Left indicator":learner.Indicator>0?"Right indicator ▶":"Indicators off",muted);
            Fill(new Rect(w-240,16,224,194),panel);Fill(new Rect(w-240,16,224,3),aqua);
            GUI.Label(new Rect(w-226,27,190,20),"TRAINING SCORE",heading);GUI.Label(new Rect(w-226,48,180,51),score+" / 100",number);
            GUI.Label(new Rect(w-226,104,200,32),$"{redViolations} red signal  ·  {speedViolations} speed\n{actorCollisions} traffic contact",muted);
            Fill(new Rect(w-226,151,195,5),subtle);Fill(new Rect(w-226,151,195*Mathf.Clamp01(farthest/route.Length),5),aqua);
            GUI.Label(new Rect(w-226,163,195,20),$"{station/1000f:F2} / {route.Length/1000f:F2} km",body);
            float nw=Mathf.Min(610,w-506); if(nw<200)nw=Mathf.Min(480,w-32);
            float nx=(w-nw)*.5f,ny=w<790?224:16;
            Fill(new Rect(nx,ny,nw,58),panel);GUI.Label(new Rect(nx+10,ny+3,nw-20,28),Navigation(),instruction);
            var next=NextSignal();string line=next==null?"No more mapped vehicle signals ahead":$"Signal {Mathf.Max(0,Mathf.RoundToInt(next.Stop-station))} m  ·  {(next.Active?next.Phase.ToString():"ahead")} (simulated)";
            GUI.Label(new Rect(nx+10,ny+29,nw-20,24),line,small);
            // Small north-independent route strip: ahead at top, learner at bottom. Arrows are based on route centreline.
            float mapY=h-180;Fill(new Rect(w-194,mapY,178,132),panel);
            var forward=route.Forward(station); var right=Vector3.Cross(Vector3.up,forward); Vector3 origin=route.At(station);
            Vector2 Map(Vector3 pt){var d=pt-origin;return new Vector2(w-105+Mathf.Clamp(Vector3.Dot(d,right),-58,58),mapY+110-Mathf.Clamp(Vector3.Dot(d,forward),-8,90));}
            Vector2 prev=Map(origin);
            for(float d=3;d<=100;d+=3){Vector2 q=Map(route.At(station+d));DrawLine(prev,q,aqua,3);prev=q;}
            Fill(new Rect(w-109,mapY+105,8,8),Color.white);GUI.Label(new Rect(w-185,mapY+3,155,20),"ROUTE AHEAD",heading);
            if(next!=null && next.Stop-station<100){var pos=Map(route.At(next.Stop));Fill(new Rect(pos.x-3,pos.y-3,6,6),next.Restricts?Color.red:Color.green);}
            float fwidth=Mathf.Min(610,w-248);float fx=16;Fill(new Rect(fx,h-156,fwidth,64),panel);
            GUI.Label(new Rect(fx+11,h-151,fwidth-22,36),feedbackTimer>0?feedback:offset>route.WidthAt(station)*.5f+2.25f?"Off route — find a safe place to rejoin.":"Observe traffic, adjust speed and signal before turning.",body);
            GUI.Label(new Rect(fx+11,h-116,fwidth-22,20),string.IsNullOrEmpty(stopFeedback)?"Coaching only — not an official exam result":stopFeedback,muted);
            Fill(new Rect(16,h-86,w-32,32),panel);
            GUI.Label(new Rect(25,h-85,w-50,28),"W/S Accelerate/Reverse   A/D Steer   Space Brake   Q/E Indicators   C Camera   M Mirrors   Z/X Glance   P Pause   R Restart",small);
            Fill(new Rect(16,h-45,w-32,31),panel);
            GUI.Label(new Rect(25,h-44,w-50,28),"© OpenStreetMap contributors (ODbL) · LGLN Niedersachsen LoD2 (CC BY 4.0, modified) · Flat pilot deck; traffic and phases simulated.",footer);
            if(paused || completed)
            {
                Fill(new Rect(0,0,w,h),new Color(.01f,.035f,.055f,.72f));float ow=Mathf.Min(480,w-24),ox=(w-ow)*.5f,oy=h*.5f-112;
                Fill(new Rect(ox,oy,ow,224),panel);GUI.Label(new Rect(ox+20,oy+14,ow-40,46),completed?"PRACTICE COMPLETE":"PAUSED",instruction);
                GUI.Label(new Rect(ox+24,oy+68,ow-48,78),completed?$"Training score: {score}/100\n{observedStops} controlled stops observed\nThis is not an official driving-exam result.":"Take a break. Resume at the same place.",body);
                if(!completed && GUI.Button(new Rect(ox+20,oy+165,ow-40,35),"Resume [P]"))TogglePause();
                if(completed && GUI.Button(new Rect(ox+20,oy+165,ow-40,35),"Drive again [R]"))ResetPractice();
            }
            GUI.matrix=old;
        }
    }
}
