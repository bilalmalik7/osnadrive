using System;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace OsnaDrive.Editor
{
    /// <summary>Generate native Unity assets, rather than committing unvalidated hand-written YAML.</summary>
    public static class PilotGraphicsSetup
    {
        const string Settings = "Assets/OsnaDrive/GeneratedGraphics";
        const string VolumeDir = "Assets/Resources/OsnaDrive/Graphics";
        const string ShaderDir = "Assets/Resources/OsnaDrive/RuntimeShaders";
        const string URP = "Packages/com.unity.render-pipelines.universal";
        static bool configuring;

        [InitializeOnLoadMethod]
        static void FirstImport()
        {
            // Delay until the package and asset database have finished importing.
            EditorApplication.delayCall += () =>
            {
                if (EditorApplication.isPlayingOrWillChangePlaymode || configuring) return;
                if (GraphicsSettings.defaultRenderPipeline != null || QualitySettings.renderPipeline != null) return;
                try { Configure(true); }
                catch (Exception e) { Debug.LogError("OsnaDrive graphics setup: " + e.Message + "\nRun OsnaDrive > Graphics > High quality after URP package import."); }
            };
        }

        [MenuItem("OsnaDrive/Graphics/High quality")]
        public static void High() => Configure(true);
        [MenuItem("OsnaDrive/Graphics/Balanced")]
        public static void Balanced() => Configure(false);

        public static void EnsureConfigured()
        {
            if (!((QualitySettings.renderPipeline ?? GraphicsSettings.defaultRenderPipeline) is UniversalRenderPipelineAsset)) Configure(true);
            EnsureProfile();
            IncludeShaders();
        }

        static void Folder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            string parent = System.IO.Path.GetDirectoryName(path).Replace('\\','/');
            Folder(parent);
            AssetDatabase.CreateFolder(parent, System.IO.Path.GetFileName(path));
        }

        static PostProcessData PackagePostProcessData()
        {
            var data = AssetDatabase.LoadAssetAtPath<PostProcessData>(URP + "/Runtime/Data/PostProcessData.asset");
            if (data != null) return data;
            foreach (string guid in AssetDatabase.FindAssets("t:PostProcessData", new[] { URP }))
            {
                data = AssetDatabase.LoadAssetAtPath<PostProcessData>(AssetDatabase.GUIDToAssetPath(guid));
                if (data != null) return data;
            }
            throw new InvalidOperationException("URP PostProcessData missing; verify Universal RP 17.0.4 package installation.");
        }

        static void Configure(bool high)
        {
            if (configuring) return;
            configuring = true;
            try
            {
                if (EditorApplication.isPlayingOrWillChangePlaymode)
                    throw new InvalidOperationException("Stop Play Mode before switching graphics preset.");
                Folder(Settings);
                string name = high ? "OsnaDrive-High" : "OsnaDrive-Balanced";
                string rendererPath = Settings + "/" + name + "-Renderer.asset";
                string pipelinePath = Settings + "/" + name + ".asset";
                var renderer = AssetDatabase.LoadAssetAtPath<UniversalRendererData>(rendererPath);
                if (renderer == null)
                {
                    renderer = ScriptableObject.CreateInstance<UniversalRendererData>();
                    renderer.name = name + " Renderer";
                    renderer.postProcessData = PackagePostProcessData();
                    renderer.renderingMode = RenderingMode.Forward;
                    AssetDatabase.CreateAsset(renderer, rendererPath);
                }
                else if (renderer.postProcessData == null) renderer.postProcessData = PackagePostProcessData();
                if (high) EnsureAmbientOcclusion(renderer);
                var pipeline = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(pipelinePath);
                if (pipeline == null)
                {
                    pipeline = UniversalRenderPipelineAsset.Create(renderer);
                    pipeline.name = name;
                    AssetDatabase.CreateAsset(pipeline, pipelinePath);
                }
                pipeline.supportsHDR = true;
                pipeline.msaaSampleCount = high ? 4 : 2;
                pipeline.renderScale = high ? 1f : .85f;
                pipeline.shadowDistance = high ? 135f : 80f;
                pipeline.shadowCascadeCount = high ? 4 : 2;
                pipeline.supportsCameraDepthTexture = high;
                pipeline.useSRPBatcher = true;
                pipeline.maxAdditionalLightsCount = high ? 4 : 2;
                // Some URP 17 settings expose only read access. Verify serialized fields
                // before changing them, so package updates fail gracefully rather than corrupting assets.
                var so = new SerializedObject(pipeline);
                SetBool(so,"m_MainLightShadowsSupported",true);
                SetBool(so,"m_SoftShadowsSupported",true);
                SetBool(so,"m_ReflectionProbeBlending",true);
                SetBool(so,"m_ReflectionProbeBoxProjection",true);
                SetNumeric(so,"m_MainLightShadowmapResolution",high ? 4096 : 2048);
                so.ApplyModifiedPropertiesWithoutUndo();
                EditorUtility.SetDirty(renderer);
                EditorUtility.SetDirty(pipeline);
                EnsureProfile();
                IncludeShaders();
                AssetDatabase.SaveAssets();
                GraphicsSettings.defaultRenderPipeline = pipeline;
                QualitySettings.renderPipeline = pipeline;
                QualitySettings.anisotropicFiltering = AnisotropicFiltering.ForceEnable;
                QualitySettings.vSyncCount = 0;
                PlayerSettings.colorSpace = ColorSpace.Linear;
                AssetDatabase.SaveAssets();
                Debug.Log($"OsnaDrive {name} assigned: {pipeline.msaaSampleCount}x MSAA, HDR, {pipeline.shadowCascadeCount} shadow cascades.");
            }
            finally { configuring = false; }
        }

        static void EnsureAmbientOcclusion(UniversalRendererData renderer)
        {
            // Native URP renderer feature, rather than a custom unsupported render pass.
            foreach (var f in renderer.rendererFeatures) if (f is ScreenSpaceAmbientOcclusion) return;
            var feature = ScriptableObject.CreateInstance<ScreenSpaceAmbientOcclusion>();
            feature.name = "Street contact shadows (SSAO)";
            AssetDatabase.AddObjectToAsset(feature, renderer);
            renderer.rendererFeatures.Add(feature);
            var settings = new SerializedObject(feature);
            SetBool(settings,"m_Settings.Downsample",true);
            SetFloat(settings,"m_Settings.Intensity",.85f);
            SetFloat(settings,"m_Settings.Radius",.20f);
            settings.ApplyModifiedPropertiesWithoutUndo();
            EditorUtility.SetDirty(feature);
            // Keep the renderer feature identifier map aligned on serialization.
            AssetDatabase.SaveAssets();
            var serializedRenderer = new SerializedObject(renderer);
            var map = serializedRenderer.FindProperty("m_RendererFeatureMap");
            if (map != null && map.isArray)
            {
                map.arraySize = renderer.rendererFeatures.Count;
                for (int i = 0; i < renderer.rendererFeatures.Count; i++)
                    if (AssetDatabase.TryGetGUIDAndLocalFileIdentifier(renderer.rendererFeatures[i], out string _, out long id))
                        map.GetArrayElementAtIndex(i).longValue = id;
                serializedRenderer.ApplyModifiedPropertiesWithoutUndo();
            }
            renderer.SetDirty();
            EditorUtility.SetDirty(renderer);
        }

        static void SetBool(SerializedObject obj,string name,bool value)
        {
            var p=obj.FindProperty(name); if(p!=null && p.propertyType==SerializedPropertyType.Boolean)p.boolValue=value;
            else Debug.LogWarning("URP setting unavailable: "+name);
        }
        static void SetFloat(SerializedObject obj,string name,float value)
        {
            var p=obj.FindProperty(name); if(p!=null && p.propertyType==SerializedPropertyType.Float)p.floatValue=value;
        }
        static void SetNumeric(SerializedObject obj,string name,int value)
        {
            var p=obj.FindProperty(name);
            if(p!=null && (p.propertyType==SerializedPropertyType.Integer||p.propertyType==SerializedPropertyType.Enum))p.intValue=value;
            else Debug.LogWarning("URP setting unavailable: "+name);
        }

        static void EnsureProfile()
        {
            Folder(VolumeDir);
            string path=VolumeDir+"/Daylight.asset";
            if(AssetDatabase.LoadAssetAtPath<VolumeProfile>(path)!=null)return;
            var profile=ScriptableObject.CreateInstance<VolumeProfile>();
            AssetDatabase.CreateAsset(profile,path);
            PilotGraphics.PopulateProfile(profile);
            foreach(var component in profile.components)AssetDatabase.AddObjectToAsset(component,profile);
            EditorUtility.SetDirty(profile);
            AssetDatabase.SaveAssets();
        }

        public static void IncludeShaders()
        {
            Folder(ShaderDir);
            string normalPath=ShaderDir+"/NormalReference.asset";
            var normal=AssetDatabase.LoadAssetAtPath<Texture2D>(normalPath);
            if(normal==null)
            {
                normal=new Texture2D(2,2,TextureFormat.RGBA32,false,true);
                normal.SetPixels(new[]{new Color(.5f,.5f,1f,1f),new Color(.5f,.5f,1f,1f),new Color(.5f,.5f,1f,1f),new Color(.5f,.5f,1f,1f)});
                normal.Apply();
                AssetDatabase.CreateAsset(normal,normalPath);
            }
            foreach(string shaderName in new[]{"Universal Render Pipeline/Lit","Universal Render Pipeline/Complex Lit","Universal Render Pipeline/Unlit","Standard","Unlit/Color","Unlit/Texture","Skybox/Procedural","Legacy Shaders/Diffuse"})
            {
                Shader shader=Shader.Find(shaderName);
                if(shader==null){Debug.LogWarning("Shader unavailable: "+shaderName);continue;}
                bool lit=shaderName.EndsWith("/Lit")||shaderName.EndsWith("/Complex Lit")||shaderName=="Standard";
                bool transparent=shaderName=="Universal Render Pipeline/Lit"||shaderName=="Standard";
                for(int variant=0;variant<(lit?(transparent?5:4):1);variant++)
                {
                    string path=ShaderDir+"/"+shaderName.Replace('/','-')+"-"+variant+".mat";
                    if(AssetDatabase.LoadAssetAtPath<Material>(path)!=null)continue;
                    var material=new Material(shader);
                    if((variant&1)!=0 && material.HasProperty("_BumpMap"))
                    {material.SetTexture("_BumpMap",normal);material.EnableKeyword("_NORMALMAP");}
                    if((variant&2)!=0 && material.HasProperty("_EmissionColor"))
                    {material.SetColor("_EmissionColor",Color.white*2);material.EnableKeyword("_EMISSION");}
                    if(variant==4)
                    {
                        if(material.HasProperty("_Surface"))material.SetFloat("_Surface",1);
                        if(material.HasProperty("_Blend"))material.SetFloat("_Blend",1);
                        if(material.HasProperty("_Mode"))material.SetFloat("_Mode",3);
                        if(material.HasProperty("_SrcBlend"))material.SetFloat("_SrcBlend",(float)BlendMode.One);
                        if(material.HasProperty("_DstBlend"))material.SetFloat("_DstBlend",(float)BlendMode.OneMinusSrcAlpha);
                        if(material.HasProperty("_ZWrite"))material.SetFloat("_ZWrite",0);
                        material.SetOverrideTag("RenderType","Transparent");
                        material.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
                        material.EnableKeyword("_ALPHAPREMULTIPLY_ON");
                        material.SetShaderPassEnabled("ShadowCaster",false);
                        material.renderQueue=(int)RenderQueue.Transparent;
                    }
                    if(shaderName.EndsWith("/Complex Lit")&&material.HasProperty("_ClearCoatMask"))
                    {material.SetFloat("_ClearCoatMask",1);material.EnableKeyword("_CLEARCOAT");}
                    AssetDatabase.CreateAsset(material,path);
                }
            }
            AssetDatabase.SaveAssets();
        }

        [MenuItem("OsnaDrive/Graphics/Validate setup")]
        public static void Validate()
        {
            var pipeline=QualitySettings.renderPipeline as UniversalRenderPipelineAsset ?? GraphicsSettings.defaultRenderPipeline as UniversalRenderPipelineAsset;
            if(pipeline==null)throw new InvalidOperationException("URP not configured.");
            if(!pipeline.supportsHDR)throw new InvalidOperationException("HDR not enabled.");
            if(Resources.Load<VolumeProfile>(PilotGraphics.ProfileResource)==null)throw new InvalidOperationException("Daylight profile not generated.");
            if(Shader.Find("Universal Render Pipeline/Lit")==null)throw new InvalidOperationException("URP Lit shader missing.");
            Debug.Log("OsnaDrive URP setup validated: "+pipeline.name+". Actual visuals and player performance require Play Mode.");
        }
    }

    /// <summary>Runs for normal Unity Build Window as well as dedicated OsnaDrive menus.</summary>
    public sealed class PilotGraphicsBuildGate : IPreprocessBuildWithReport
    {
        public int callbackOrder => -100;
        public void OnPreprocessBuild(BuildReport report)
        {
            // Do not change pipeline assets midway through a build. Require the editor setup first.
            PilotGraphicsSetup.Validate();
        }
    }
}
