using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace OsnaDrive
{
    /// <summary>Daylight grading stays readable; no depth of field, motion blur or coloured lens fringing.</summary>
    public sealed class PilotGraphics : MonoBehaviour
    {
        public const string ProfileResource = "OsnaDrive/Graphics/Daylight";
        LearnerVehicle learner;
        ReflectionProbe probe;
        int pendingProbe = -1;
        float nextProbeTime, smoothedFrameTime = .01667f;
        Vector3 lastProbePosition;
        bool diagnostics, ownsProfile;
        VolumeProfile profile;
        GUIStyle diagnosticStyle;

        public static void Install(LearnerVehicle vehicle)
        {
            var go = new GameObject("OsnaDrive · URP daylight");
            var graphics = go.AddComponent<PilotGraphics>();
            graphics.learner = vehicle;
            graphics.Configure();
        }

        public static void PopulateProfile(VolumeProfile profile)
        {
            var tone = profile.Add<Tonemapping>(true);
            tone.mode.Override(TonemappingMode.Neutral);
            var grade = profile.Add<ColorAdjustments>(true);
            grade.postExposure.Override(.10f);
            grade.contrast.Override(5f);
            grade.saturation.Override(-2f);
            var white = profile.Add<WhiteBalance>(true);
            white.temperature.Override(1f);
            white.tint.Override(0f);
            var bloom = profile.Add<Bloom>(true);
            bloom.threshold.Override(1.35f);
            bloom.intensity.Override(.16f);
            bloom.scatter.Override(.55f);
            bloom.highQualityFiltering.Override(false);
        }

        void Configure()
        {
            var pipeline = GraphicsSettings.currentRenderPipeline as UniversalRenderPipelineAsset;
            if (pipeline == null)
            {
                Debug.LogWarning("OsnaDrive URP is not assigned. Use OsnaDrive > Graphics > High quality in the editor.");
                return;
            }

            Camera camera = Camera.main;
            if (camera != null)
            {
                camera.allowHDR = true;
                camera.allowMSAA = true;
                var extra = camera.GetUniversalAdditionalCameraData();
                extra.renderPostProcessing = true;
                extra.renderShadows = true;
                // MSAA is set on the pipeline asset. Don't stack blurry FXAA on top.
                extra.antialiasing = AntialiasingMode.None;
                extra.volumeLayerMask = 1 << gameObject.layer;
            }

            profile = Resources.Load<VolumeProfile>(ProfileResource);
            if (profile == null)
            {
                profile = ScriptableObject.CreateInstance<VolumeProfile>();
                PopulateProfile(profile);
                ownsProfile = true;
                Debug.LogWarning("Runtime daylight profile fallback used. Generate the persistent URP profile before building.");
            }
            var volume = gameObject.AddComponent<Volume>();
            volume.isGlobal = true;
            volume.priority = 10;
            volume.sharedProfile = profile;

            // Realtime local environment reflection sampled at intervals, not a per-frame cubemap.
            // No collision layers are changed. Near clip excludes close parts of the car
            // while capturing the surrounding buildings.
            if (pipeline.renderScale >= .95f && SystemInfo.supportsRenderTextures)
            {
                var reflection = new GameObject("Street environment reflection");
                reflection.transform.SetParent(transform, false);
                probe = reflection.AddComponent<ReflectionProbe>();
                probe.mode = ReflectionProbeMode.Realtime;
                probe.refreshMode = ReflectionProbeRefreshMode.ViaScripting;
                probe.timeSlicingMode = ReflectionProbeTimeSlicingMode.IndividualFaces;
                probe.resolution = 128;
                probe.hdr = true;
                probe.cullingMask = ~(1 << 30); // Exclude the optional mirror display surfaces.
                probe.size = new Vector3(110f, 35f, 110f);
                probe.blendDistance = 12f;
                probe.nearClipPlane = 3.2f;
                probe.farClipPlane = 100f;
                probe.intensity = .85f;
                probe.clearFlags = ReflectionProbeClearFlags.Skybox;
                nextProbeTime = Time.unscaledTime + 1.5f;
                lastProbePosition = new Vector3(float.MaxValue, 0, 0);
            }
            Debug.Log($"OsnaDrive graphics: URP {pipeline.name}, render scale {pipeline.renderScale:F2}, {pipeline.msaaSampleCount}x MSAA, HDR {pipeline.supportsHDR}.");
        }

        void Update()
        {
            smoothedFrameTime = Mathf.Lerp(smoothedFrameTime, Time.unscaledDeltaTime, .06f);
            if (Input.GetKeyDown(KeyCode.F8)) diagnostics = !diagnostics;
            if (probe == null || learner == null) return;
            if (pendingProbe >= 0)
            {
                if (!probe.IsFinishedRendering(pendingProbe)) return;
                pendingProbe = -1;
            }
            if (Time.unscaledTime < nextProbeTime || Time.timeScale == 0) return;
            Vector3 position = learner.transform.position + Vector3.up * 2.2f;
            if (Vector3.Distance(position, lastProbePosition) < 38f) return;
            probe.transform.position = position;
            lastProbePosition = position;
            pendingProbe = probe.RenderProbe();
            nextProbeTime = Time.unscaledTime + 6f;
        }

        void OnGUI()
        {
            if (!diagnostics) return;
            if (diagnosticStyle == null)
                diagnosticStyle = new GUIStyle(GUI.skin.box) { alignment = TextAnchor.MiddleLeft, fontSize = 13, wordWrap = true };
            var pipeline = GraphicsSettings.currentRenderPipeline as UniversalRenderPipelineAsset;
            string mode = pipeline == null ? "Built-in fallback" : pipeline.name + " · " + pipeline.msaaSampleCount + "x MSAA";
            GUI.Box(new Rect(16, 215, 285, 54),
                $"{mode}\n{1f / Mathf.Max(.001f, smoothedFrameTime):F0} FPS · {smoothedFrameTime * 1000f:F1} ms (live estimate)", diagnosticStyle);
        }

        void OnDestroy()
        {
            if (!ownsProfile || profile == null) return;
            foreach (var component in profile.components) Destroy(component);
            Destroy(profile);
        }
    }
}
