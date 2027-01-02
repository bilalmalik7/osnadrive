using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace OsnaDrive.Editor
{
    public static class PilotProject
    {
        const string ScenePath = "Assets/Scenes/OsnaDrivePilot.unity";
        [MenuItem("OsnaDrive/Open Pilot Scene")]
        public static void OpenPilotScene()
        {
            EnsureScene();
            if (EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo())
                EditorSceneManager.OpenScene(ScenePath);
        }
        static void EnsureScene()
        {
            if (!File.Exists(ScenePath))
            {
                Directory.CreateDirectory("Assets/Scenes");
                var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Additive);
                EditorSceneManager.SaveScene(scene, ScenePath);
                EditorSceneManager.CloseScene(scene, true);
            }
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
            PlayerSettings.productName = "OsnaDrive";
            PlayerSettings.companyName = "OsnaDrive";
        }

        [MenuItem("OsnaDrive/Validate Packaged Map")]
        public static void ValidateMap()
        {
            PilotData data = PilotData.Load();
            Debug.Log($"Validated map schema {data.schema}: {data.routeId}, {data.lengthMetres:F0} m; {data.roads.Length} roads; {data.buildings.Length} buildings; {data.hazards.Length} hazards.");
        }

        // Runtime-generated materials need references in player builds to avoid shader stripping.
        static void IncludeShaders()
        {
            const string dir = "Assets/Resources/OsnaDrive/RuntimeShaders";
            if (!AssetDatabase.IsValidFolder(dir)) AssetDatabase.CreateFolder("Assets/Resources/OsnaDrive", "RuntimeShaders");
            foreach (string shaderName in new[] {"Standard", "Unlit/Color", "Skybox/Procedural", "Legacy Shaders/Diffuse"})
            {
                Shader shader = Shader.Find(shaderName);
                if (shader == null) continue;
                string path = dir + "/" + shaderName.Replace('/', '-') + ".mat";
                if (AssetDatabase.LoadAssetAtPath<Material>(path) == null)
                    AssetDatabase.CreateAsset(new Material(shader), path);
            }
            AssetDatabase.SaveAssets();
        }

        [MenuItem("OsnaDrive/Build/macOS")]
        public static void BuildMacOS() => Build(BuildTarget.StandaloneOSX, "Builds/macOS/OsnaDrive.app");
        [MenuItem("OsnaDrive/Build/Windows")]
        public static void BuildWindows() => Build(BuildTarget.StandaloneWindows64, "Builds/Windows/OsnaDrive.exe");
        [MenuItem("OsnaDrive/Build/Linux")]
        public static void BuildLinux() => Build(BuildTarget.StandaloneLinux64, "Builds/Linux/OsnaDrive");
        static void Build(BuildTarget target, string path)
        {
            EnsureScene();
            ValidateMap();
            IncludeShaders();
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            var result = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ScenePath }, target = target, locationPathName = path, options = BuildOptions.None
            });
            if (result.summary.result != BuildResult.Succeeded)
                throw new System.InvalidOperationException("Unity player build failed: " + result.summary.result);
            Debug.Log("OsnaDrive built: " + path);
        }
    }
}
