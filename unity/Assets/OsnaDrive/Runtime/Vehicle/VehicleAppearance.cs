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
        readonly Material tail, brake, reverse, indicatorLeft, indicatorRight, dayLight, dial, trimChrome, needleMaterial;
        readonly List<Texture2D> detailTextures = new List<Texture2D>();
        readonly List<Material> ownedMaterials = new List<Material>();
        readonly List<Mesh> ownedMeshes = new List<Mesh>();
        readonly List<MirrorFeed> mirrors = new List<MirrorFeed>();
        Transform steeringWheel, speedNeedle;
        bool cockpitView, mirrorFeedsEnabled;
        readonly List<GameObject> windows = new List<GameObject>();
        readonly List<GameObject> interior = new List<GameObject>();

        internal VehicleAppearance(Transform parent)
        {
            root = new GameObject("Vehicle exterior and interior").transform;
            root.SetParent(parent, false);
            paint = Mat("Atlantic blue clear-coat", new Color(.078f,.255f,.43f),.55f,.81f,true);
            SetFloat(paint,"_ClearCoat",1f);
            SetFloat(paint,"_ClearCoatMask",.95f);
            SetFloat(paint,"_ClearCoatSmoothness",.94f);
            if(paint.HasProperty("_ClearCoatMask")) paint.EnableKeyword("_CLEARCOAT");
            black = Mat("Satin black", new Color(.055f,.061f,.069f),.06f,.41f);
            bumper = Mat("Lower bumper", new Color(.045f,.055f,.065f),.08f,.23f);
            rubber = Mat("Tire rubber", new Color(.115f,.115f,.118f),0,.27f);
            glass = Mat("Reflective tinted glass", new Color(.105f,.155f,.205f,.61f),.02f,.95f);
            TransparentGlass(glass);
            alloy = Mat("Machined alloy", new Color(.62f,.65f,.68f),.93f,.62f);
            white = Mat("Headlamp lens", new Color(.80f,.89f,.96f),.15f,.83f);
            tail = Mat("Rear lens", new Color(.49f,.048f,.025f),.2f,.58f);
            brake = Mat("Brake lamps",new Color(.47f,.025f,.012f),.12f,.67f);
            reverse = Mat("Reverse lamps",new Color(.55f,.60f,.65f),.12f,.66f);
            plate = Mat("Neutral plate",new Color(.82f,.83f,.77f),.05f,.38f);
            indicatorLeft = Mat("Amber left", new Color(.66f,.29f,.015f),.15f,.64f);
            indicatorRight = Mat("Amber right", new Color(.66f,.29f,.015f),.15f,.64f);
            cabinTrim = Mat("Charcoal fabric and dashboard",new Color(.145f,.15f,.16f),0,.27f);
            trimChrome = Mat("Satin interior accent",new Color(.30f,.32f,.34f),.87f,.52f);
            dayLight = Mat("Daytime running lamps",new Color(.78f,.87f,.97f),.02f,.87f);
            dial = Mat("Instrument backlighting",new Color(.35f,.48f,.58f),0,.3f);
            needleMaterial = Mat("Instrument needle",new Color(.82f,.19f,.032f),0,.35f);
            Emission(needleMaterial,true,new Color(.87f,.11f,.016f)*.7f);
            Emission(dayLight,true,new Color(.72f,.86f,1f)*1.6f);
            Emission(tail,true,new Color(.82f,.02f,.01f)*.18f);
            Emission(dial,true,new Color(.46f,.64f,.75f)*.45f);
            DetailMaps();
            MakeBody(); MakeCabin(); MakeDetails(); MakeInterior();
            SetCockpit(false);
        }

        static void SetFloat(Material m,string property,float value)
        { if(m.HasProperty(property)) m.SetFloat(property,value); }

        Material Mat(string name, Color color, float metallic, float smooth,bool clearCoat=false)
        {
            bool urp=GraphicsSettings.currentRenderPipeline!=null;
            var shader = urp && clearCoat ? Shader.Find("Universal Render Pipeline/Complex Lit") : null;
            if(shader==null) shader=urp ? Shader.Find("Universal Render Pipeline/Lit") : Shader.Find("Standard");
            if (shader == null) shader = Shader.Find("Standard") ?? Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Diffuse");
            var m = new Material(shader) {name = name, color = color};
            if (m.HasProperty("_BaseColor")) m.SetColor("_BaseColor",color);
            if (m.HasProperty("_Metallic")) m.SetFloat("_Metallic",metallic);
            if (m.HasProperty("_Smoothness")) m.SetFloat("_Smoothness",smooth);
            if (m.HasProperty("_Glossiness")) m.SetFloat("_Glossiness",smooth);
            SetFloat(m,"_SmoothnessTextureChannel",0);
            SetFloat(m,"_EnvironmentReflections",1);
            SetFloat(m,"_SpecularHighlights",1);
            m.enableInstancing=true;
            ownedMaterials.Add(m);return m;
        }

        static void TransparentGlass(Material m)
        {
            // Premultiplied transparent surface: windows are separate from the opaque body,
            // do not write depth, and remain depth-tested. Standard fallback uses its Transparent mode.
            SetFloat(m,"_Surface",1);SetFloat(m,"_Blend",1);SetFloat(m,"_Mode",3);
            SetFloat(m,"_AlphaClip",0);
            SetFloat(m,"_SrcBlend",(float)BlendMode.One);SetFloat(m,"_DstBlend",(float)BlendMode.OneMinusSrcAlpha);
            SetFloat(m,"_SrcBlendAlpha",(float)BlendMode.One);SetFloat(m,"_DstBlendAlpha",(float)BlendMode.OneMinusSrcAlpha);
            SetFloat(m,"_ZWrite",0);
            m.SetOverrideTag("RenderType","Transparent");
            m.DisableKeyword("_ALPHATEST_ON");m.DisableKeyword("_ALPHABLEND_ON");
            m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");m.EnableKeyword("_ALPHAPREMULTIPLY_ON");
            m.SetShaderPassEnabled("ShadowCaster",false);m.renderQueue=(int)RenderQueue.Transparent;
        }

        // Original tileable procedural texture maps. Normal maps are generated in linear colour space.
        void DetailMaps()
        {
            const int n=128;
            var tireHeight=new float[n*n]; var fabricHeight=new float[n*n];
            var tireColor=new Color32[n*n];
            for(int y=0;y<n;y++) for(int x=0;x<n;x++)
            {
                float u=(float)x/n,v=(float)y/n;
                float center=Mathf.Abs(v-.5f);
                float longitudinal=Mathf.Abs(Mathf.Sin(v*8f*Mathf.PI));
                // Circumferential grooves and angled sipes on the tread; less detail on sidewall.
                float chevron=Mathf.Abs(Mathf.Sin((u*20f+Mathf.Abs(v-.5f)*7f)*Mathf.PI*2f));
                float onTread=1f-Mathf.SmoothStep(0f,1f,Mathf.InverseLerp(.21f,.31f,center));
                float groove=onTread*Mathf.Max(1f-Mathf.SmoothStep(0f,1f,Mathf.InverseLerp(.12f,.48f,longitudinal)),
                    .74f*(1f-Mathf.SmoothStep(0f,1f,Mathf.InverseLerp(.10f,.42f,chevron))));
                float grain=(Mathf.PerlinNoise(u*35f+4f,v*35f+9f)-.5f)*.11f;
                tireHeight[y*n+x]=.74f-.54f*groove+grain;
                byte shade=(byte)Mathf.Clamp(230f-55f*groove+grain*35f,0f,255f);
                tireColor[y*n+x]=new Color32(shade,shade,shade,255);
                fabricHeight[y*n+x]=.48f+.18f*Mathf.Sin(u*32f*Mathf.PI*2f)*Mathf.Sin(v*32f*Mathf.PI*2f)+grain;
            }
            var tireBase = new Texture2D(n,n,TextureFormat.RGBA32,true,false) { name="Generated tread albedo",wrapMode=TextureWrapMode.Repeat,filterMode=FilterMode.Trilinear,anisoLevel=4 };
            tireBase.SetPixels32(tireColor);tireBase.Apply(true,true);detailTextures.Add(tireBase);
            if(rubber.HasProperty("_BaseMap")) rubber.SetTexture("_BaseMap",tireBase);
            if(rubber.HasProperty("_MainTex")) rubber.SetTexture("_MainTex",tireBase);
            AssignNormal(rubber,NormalTexture(tireHeight,n,2.2f,"Generated tread normal"));
            AssignNormal(cabinTrim,NormalTexture(fabricHeight,n,.55f,"Generated dashboard weave normal"));
        }
        Texture2D NormalTexture(float[] h,int n,float strength,string name)
        {
            var t=new Texture2D(n,n,TextureFormat.RGBA32,true,true) { name=name,wrapMode=TextureWrapMode.Repeat,filterMode=FilterMode.Trilinear,anisoLevel=4 };
            var colors=new Color[n*n];
            for(int y=0;y<n;y++) for(int x=0;x<n;x++)
            {
                float dx=(h[y*n+(x+1)%n]-h[y*n+(x+n-1)%n])*strength;
                float dy=(h[((y+1)%n)*n+x]-h[((y+n-1)%n)*n+x])*strength;
                Vector3 normal=new Vector3(-dx,-dy,1f).normalized;
                colors[y*n+x]=new Color(.5f+.5f*normal.x,.5f+.5f*normal.y,.5f+.5f*normal.z,1);
            }
            t.SetPixels(colors);t.Apply(true,true);detailTextures.Add(t);return t;
        }
        static void AssignNormal(Material material,Texture2D texture)
        {
            if(!material.HasProperty("_BumpMap"))return;
            material.SetTexture("_BumpMap",texture);SetFloat(material,"_BumpScale",.8f);material.EnableKeyword("_NORMALMAP");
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
                Cube("Headlamp housing",root,black,new Vector3(side*.62f,.70f,2.050f),new Vector3(.425f,.135f,.16f),Quaternion.Euler(0,side*10f,0));
                Cube("Headlamp lens",root,white,new Vector3(side*.62f,.711f,2.119f),new Vector3(.37f,.087f,.028f),Quaternion.Euler(0,side*10f,0));
                Cube("DRL LED blade",root,dayLight,new Vector3(side*.62f,.751f,2.133f),new Vector3(.35f,.018f,.018f),Quaternion.Euler(0,side*10f,0));
                Cube("Headlamp LED projector",root,dayLight,new Vector3(side*.59f,.699f,2.139f),new Vector3(.074f,.047f,.012f));
                Cube("Front turn signal",root,side<0?indicatorLeft:indicatorRight,new Vector3(side*.77f,.69f,2.031f),new Vector3(.105f,.09f,.17f));
                Cube("Tail lens",root,tail,new Vector3(side*.67f,.77f,-2.045f),new Vector3(.35f,.17f,.13f));
                Cube("Brake strip",root,brake,new Vector3(side*.67f,.80f,-2.115f),new Vector3(.29f,.042f,.025f));
                Cube("Rear indicator",root,side<0?indicatorLeft:indicatorRight,new Vector3(side*.70f,.738f,-2.118f),new Vector3(.20f,.044f,.022f));
                Cube("Reverse strip",root,reverse,new Vector3(side*.49f,.738f,-2.114f),new Vector3(.11f,.044f,.024f));
                // The wing mirrors use distinct inward-facing silver surfaces (not a fabricated reflection image).
                Cube("Mirror mount",root,black,new Vector3(side*.866f,1.03f,.67f),new Vector3(.20f,.063f,.10f));
                Cube("Mirror housing",root,paint,new Vector3(side*.995f,1.08f,.67f),new Vector3(.24f,.13f,.16f));
                Cube("Mirror glass",root,alloy,new Vector3(side*.995f,1.08f,.583f),new Vector3(.194f,.095f,.014f));
                AddMirror(side<0?"Left mirror":"Right mirror",new Vector3(side*1.013f,1.08f,.572f),.184f,.084f,
                    new Vector3(side*1.035f,1.09f,.50f),new Vector3(side*.22f,-.015f,-1f),256,116);
                Cube("Door handle",root,black,new Vector3(side*.878f,.86f,.14f),new Vector3(.018f,.04f,.15f));
                Cube("Rear door handle",root,black,new Vector3(side*.878f,.86f,-.73f),new Vector3(.018f,.04f,.15f));
                // Fine panel gap, not an exaggerated outline.
                Cube("Door seam",root,black,new Vector3(side*.869f,.68f,-.36f),new Vector3(.006f,.34f,.012f));
                Cube("Window belt trim",root,trimChrome,new Vector3(side*.76f,.945f,-.31f),new Vector3(.018f,.018f,1.53f));
                Cube("Lower sill trim",root,black,new Vector3(side*.856f,.35f,0),new Vector3(.016f,.038f,1.58f));
            }
            Cube("High-mounted brake lamp",root,brake,new Vector3(0,1.455f,-.905f),new Vector3(.45f,.035f,.035f));
            Cube("Hatch release",root,black,new Vector3(0,.762f,-2.106f),new Vector3(.19f,.032f,.037f));
            Cube("Rear bumper reflector left",root,tail,new Vector3(-.69f,.439f,-2.127f),new Vector3(.115f,.034f,.018f));
            Cube("Rear bumper reflector right",root,tail,new Vector3(.69f,.439f,-2.127f),new Vector3(.115f,.034f,.018f));
        }
        void MakeInterior()
        {
            // A dashboard is built beneath the windscreen; no full-screen ornament obstructs the road.
            interior.Add(Cube("Dashboard",root,cabinTrim,new Vector3(0,1.015f,.58f),new Vector3(1.35f,.17f,.57f)));
            interior.Add(Cube("Instrument binnacle",root,black,new Vector3(-.38f,1.13f,.51f),new Vector3(.37f,.09f,.16f)));
            // Speed dial is linked to rigidbody speed, not a fictional value printed in the cockpit.
            var gauge = new GameObject("Speed dial").transform;gauge.SetParent(root,false);
            gauge.localPosition=new Vector3(-.38f,1.148f,.419f);
            Cube("Dial face",gauge,black,Vector3.zero,new Vector3(.123f,.095f,.006f));
            for(int tick=0;tick<=12;tick++)
            {
                float a=(135f-tick*22.5f)*Mathf.Deg2Rad;
                Cube("Speed dial tick",gauge,dial,new Vector3(Mathf.Cos(a)*.040f,Mathf.Sin(a)*.040f,-.005f),
                    new Vector3(.010f,.002f,.003f),Quaternion.Euler(0,0,a*Mathf.Rad2Deg));
            }
            speedNeedle=new GameObject("Live speed needle").transform; speedNeedle.SetParent(gauge,false);
            speedNeedle.localPosition=new Vector3(0,0,-.008f);
            Cube("Needle",speedNeedle,needleMaterial,new Vector3(.021f,0,0),new Vector3(.040f,.0025f,.005f));
            interior.Add(Cube("Centre vents",root,black,new Vector3(.20f,1.105f,.40f),new Vector3(.32f,.052f,.033f)));
            for(int i=0;i<5;i++) interior.Add(Cube("Vent slat",root,trimChrome,new Vector3(.20f-.128f+i*.064f,1.107f,.380f),new Vector3(.037f,.014f,.007f)));
            interior.Add(Cube("Centre console screen",root,black,new Vector3(.18f,1.066f,.359f),new Vector3(.18f,.064f,.015f)));
            for(int i=0;i<3;i++) interior.Add(Cube("Console control",root,trimChrome,new Vector3(.08f+i*.10f,.995f,.344f),new Vector3(.046f,.024f,.02f)));
            var rearMirror=new Vector3(.02f,1.42f,.70f);
            interior.Add(Cube("Interior mirror bezel",root,black,rearMirror,new Vector3(.247f,.076f,.027f)));
            AddMirror("Rearview mirror",rearMirror+new Vector3(0,0,-.016f),.231f,.062f,
                new Vector3(.02f,1.42f,.62f),new Vector3(0,-.025f,-1),320,96);
            var steering = new GameObject("Steering wheel"); steering.transform.SetParent(root,false);
            steering.transform.localPosition = new Vector3(-.37f,1.073f,.32f); steering.transform.localRotation = Quaternion.Euler(19f,0,0);
            steeringWheel=steering.transform;
            interior.Add(steering);
            // Tire ring mesh with a hole for the wheel's rim (a torus avoids blocking driver's view).
            var torus = Torus(.143f,.019f,28,8);
            MeshObject("Steering rim",torus,black,steering.transform);
            Cube("Steering centre",steering.transform,cabinTrim,Vector3.zero,new Vector3(.12f,.085f,.045f));
            Cube("Steering spoke",steering.transform,trimChrome,Vector3.zero,new Vector3(.26f,.026f,.027f));
            Cube("Steering lower spoke",steering.transform,trimChrome,new Vector3(0,-.072f,0),new Vector3(.038f,.12f,.029f));
            Cube("Steering horn centre",steering.transform,black,new Vector3(0,0,-.027f),new Vector3(.09f,.064f,.015f));
            foreach(float side in new[]{-1f,1f})
            {
                interior.Add(Cube("Front seat",root,cabinTrim,new Vector3(side*.37f,.74f,-.24f),new Vector3(.45f,.14f,.57f)));
                interior.Add(Cube("Seat back",root,cabinTrim,new Vector3(side*.37f,1.04f,-.50f),new Vector3(.44f,.56f,.13f),Quaternion.Euler(10f,0,0)));
                interior.Add(Cube("Head rest",root,cabinTrim,new Vector3(side*.37f,1.37f,-.55f),new Vector3(.25f,.19f,.13f)));
                interior.Add(Cube("Side door trim",root,cabinTrim,new Vector3(side*.79f,.89f,-.12f),new Vector3(.04f,.19f,1.12f)));
                interior.Add(Cube("Door arm rest",root,black,new Vector3(side*.75f,.91f,-.12f),new Vector3(.11f,.058f,.57f)));
            }
        }
        internal Transform MakeWheel(int i)
        {
            var obj = new GameObject("Rolling visual wheel " + i); obj.transform.SetParent(root,false);
            var tireProfile = new[]{new Vector2(-.112f,.20f),new Vector2(-.115f,.262f),new Vector2(-.095f,.30f),new Vector2(-.068f,.31f),
                new Vector2(.068f,.31f),new Vector2(.095f,.30f),new Vector2(.115f,.262f),new Vector2(.112f,.20f)};
            MeshObject("Round tire",Lathe(tireProfile,64),rubber,obj.transform);
            MeshObject("Alloy rim",Lathe(new[]{new Vector2(-.118f,.196f),new Vector2(-.10f,.207f),new Vector2(.10f,.207f),new Vector2(.118f,.196f)},32),alloy,obj.transform);
            // Add inset dark discs and silver spokes on both sides, rotating with physics pose.
            foreach(float side in new[]{-1f,1f})
            {
                MeshObject("Hub inset",Lathe(new[]{new Vector2(side*.119f,.171f),new Vector2(side*.121f,.171f)},40),black,obj.transform);
                for(int s=0;s<10;s++)
                {
                    var a=s*36f*Mathf.Deg2Rad;
                    Cube("Alloy spoke",obj.transform,alloy,new Vector3(side*.125f,Mathf.Cos(a)*.10f,Mathf.Sin(a)*.10f),new Vector3(.021f,.139f,.024f),Quaternion.Euler(s*36f,0,0));
                }
                MeshObject("Hub cap",Lathe(new[]{new Vector2(side*.126f,.057f),new Vector2(side*.14f,.049f)},24),alloy,obj.transform);
            }
            return obj.transform;
        }
        internal void SetCockpit(bool active)
        {
            cockpitView=active;
            foreach(var g in windows) g.SetActive(!active);
            UpdateMirrors();
        }
        internal void ToggleMirrorFeeds() { mirrorFeedsEnabled=!mirrorFeedsEnabled;UpdateMirrors(); }
        internal void SetDashboard(float speedKmh,float steeringAngle)
        {
            if(speedNeedle!=null)speedNeedle.localRotation=Quaternion.Euler(0,0,135f-Mathf.Clamp01(speedKmh/120f)*270f);
            if(steeringWheel!=null)steeringWheel.localRotation=Quaternion.Euler(19f,0,-steeringAngle*12f);
        }
        void UpdateMirrors()
        {
            bool show=cockpitView && mirrorFeedsEnabled;
            foreach(var m in mirrors)
            {
                m.Camera.enabled=show;
                m.Screen.SetActive(show);
            }
        }

        // Real camera feeds are opt-in [M]. Small targets, no audio listeners, no recursive screens,
        // no MainCamera tag, and cameras remain disabled during chase view.
        const int MirrorScreenLayer=30;
        sealed class MirrorFeed
        {
            public Camera Camera;
            public GameObject Screen;
            public RenderTexture Target;
            public Material Material;
        }
        void AddMirror(string name,Vector3 screenPosition,float width,float height,
            Vector3 eye,Vector3 viewDirection,int pixelsWide,int pixelsHigh)
        {
            var shader=GraphicsSettings.currentRenderPipeline!=null
                ? Shader.Find("Universal Render Pipeline/Unlit") : Shader.Find("Unlit/Texture");
            if(shader==null) shader=Shader.Find("Unlit/Texture");
            if(shader==null)return;
            var texture=new RenderTexture(pixelsWide,pixelsHigh,16,RenderTextureFormat.ARGB32) {
                name=name+" render surface",filterMode=FilterMode.Bilinear,wrapMode=TextureWrapMode.Clamp,
                antiAliasing=1,useMipMap=false,autoGenerateMips=false };
            texture.Create();
            var m = new Material(shader){name=name+" display"};
            if(m.HasProperty("_BaseMap"))m.SetTexture("_BaseMap",texture);
            if(m.HasProperty("_MainTex"))m.SetTexture("_MainTex",texture);
            if(m.HasProperty("_BaseColor"))m.SetColor("_BaseColor",Color.white);
            if(m.HasProperty("_Color"))m.SetColor("_Color",Color.white);
            var mesh=new Mesh{name=name+" screen"};
            mesh.vertices=new[]{new Vector3(-width*.5f,-height*.5f,0),new Vector3(-width*.5f,height*.5f,0),
                new Vector3(width*.5f,height*.5f,0),new Vector3(width*.5f,-height*.5f,0)};
            // Invert u to represent a mirror, not a conventional rear camera display.
            mesh.uv=new[]{Vector2.right,Vector2.one,Vector2.up,Vector2.zero};
            mesh.triangles=new[]{0,1,2,0,2,3};mesh.RecalculateNormals();mesh.RecalculateBounds();
            var screen=MeshObject(name+" feed",mesh,m,root);screen.transform.localPosition=screenPosition;
            screen.layer=MirrorScreenLayer;screen.SetActive(false);
            var sr=screen.GetComponent<MeshRenderer>();sr.shadowCastingMode=ShadowCastingMode.Off;sr.receiveShadows=false;
            var go=new GameObject(name+" capture");go.transform.SetParent(root,false);
            go.transform.localPosition=eye;go.transform.localRotation=Quaternion.LookRotation(viewDirection,Vector3.up);
            var cam=go.AddComponent<Camera>();cam.enabled=false;cam.targetTexture=texture;
            cam.depth=-10-mirrors.Count;cam.nearClipPlane=.07f;cam.farClipPlane=95f;cam.fieldOfView=36f;cam.aspect=(float)pixelsWide/pixelsHigh;
            cam.allowHDR=false;cam.allowMSAA=false;cam.useOcclusionCulling=false;
            cam.cullingMask=~(1<<MirrorScreenLayer);
            mirrors.Add(new MirrorFeed{Camera=cam,Screen=screen,Target=texture,Material=m});
        }

        internal void Dispose()
        {
            foreach(var m in mirrors)
            {
                if(m.Camera!=null){m.Camera.enabled=false;m.Camera.targetTexture=null;}
                if(m.Target!=null){m.Target.Release();Object.Destroy(m.Target);}
                if(m.Material!=null)Object.Destroy(m.Material);
            }
            foreach(var t in detailTextures)if(t!=null)Object.Destroy(t);
            foreach(var m in ownedMaterials)if(m!=null)Object.Destroy(m);
            foreach(var mesh in ownedMeshes)if(mesh!=null)Object.Destroy(mesh);
        }
        internal void SetLights(bool braking,int indicator,bool blink,bool reversing)
        {
            Emission(brake,braking,new Color(1f,.035f,.008f)*2.5f);
            Emission(reverse,reversing,new Color(.90f,.95f,1f)*1.45f);
            Emission(indicatorLeft,blink && indicator == -1,new Color(1f,.28f,.006f)*2.1f);
            Emission(indicatorRight,blink && indicator == 1,new Color(1f,.28f,.006f)*2.1f);
        }
        static void Emission(Material m,bool active,Color color)
        {
            if(!m.HasProperty("_EmissionColor")) return;
            if(active) m.EnableKeyword("_EMISSION"); else m.DisableKeyword("_EMISSION");
            m.SetColor("_EmissionColor", active ? color : Color.black);
            m.globalIlluminationFlags=MaterialGlobalIlluminationFlags.None;
        }
        void Window(string name,Vector3 a,Vector3 b,Vector3 c,Vector3 d)
        {
            // Both sides use distinct vertices to avoid cancelling normals.
            var mesh = new Mesh { name=name, vertices=new[]{a,b,c,d,a,d,c,b}, triangles=new[]{0,1,2,0,2,3,4,5,6,4,6,7} };
            mesh.uv=new[]{Vector2.zero,Vector2.right,Vector2.one,Vector2.up,Vector2.zero,Vector2.up,Vector2.one,Vector2.right};
            mesh.RecalculateNormals(); mesh.RecalculateBounds();
            var pane=MeshObject(name,mesh,glass,root);
            pane.GetComponent<MeshRenderer>().shadowCastingMode=ShadowCastingMode.Off;
            windows.Add(pane);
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
        GameObject MeshObject(string name,Mesh mesh,Material mat,Transform parent)
        {
            var go=new GameObject(name,typeof(MeshFilter),typeof(MeshRenderer)); go.transform.SetParent(parent,false);
            go.GetComponent<MeshFilter>().sharedMesh=mesh; go.GetComponent<MeshRenderer>().sharedMaterial=mat; ownedMeshes.Add(mesh); return go;
        }
        static Mesh Loft(Vector3[][] rings)
        {
            int n=rings[0].Length,stride=n+1;
            var v=new List<Vector3>();var uv=new List<Vector2>();var t=new List<int>();
            // Duplicate seam vertices for stable UV interpolation. Flat caps have separate normals.
            for(int j=0;j<rings.Length;j++) for(int k=0;k<=n;k++)
            {
                v.Add(rings[j][k%n]);uv.Add(new Vector2((float)k/n,(float)j/(rings.Length-1)));
            }
            for(int j=0;j<rings.Length-1;j++) for(int k=0;k<n;k++)
            {
                int a=j*stride+k,b=a+1,c=b+stride,d=a+stride;t.AddRange(new[]{a,b,c,a,c,d});
            }
            int first=v.Count;v.AddRange(rings[0]);
            for(int i=0;i<n;i++)uv.Add(new Vector2(.5f+Mathf.Cos(i*2f*Mathf.PI/n)*.5f,.5f+Mathf.Sin(i*2f*Mathf.PI/n)*.5f));
            int last=v.Count;v.AddRange(rings[rings.Length-1]);
            for(int i=0;i<n;i++)uv.Add(new Vector2(.5f+Mathf.Cos(i*2f*Mathf.PI/n)*.5f,.5f+Mathf.Sin(i*2f*Mathf.PI/n)*.5f));
            for(int k=1;k<n-1;k++){t.AddRange(new[]{first,first+k+1,first+k});t.AddRange(new[]{last,last+k,last+k+1});}
            var mesh=new Mesh();mesh.SetVertices(v);mesh.SetUVs(0,uv);mesh.SetTriangles(t,0);mesh.RecalculateNormals();
            var normals=mesh.normals;
            for(int j=0;j<rings.Length;j++)
            {
                int i=j*stride;Vector3 normal=(normals[i]+normals[i+n]).normalized;
                normals[i]=normals[i+n]=normal;
            }
            mesh.normals=normals;mesh.RecalculateTangents();mesh.RecalculateBounds();
            return mesh;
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
