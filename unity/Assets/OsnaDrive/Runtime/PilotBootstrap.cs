using UnityEngine;
using UnityEngine.SceneManagement;

namespace OsnaDrive
{
    public sealed class PilotBootstrap : MonoBehaviour
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Install()
        {
            if (Object.FindFirstObjectByType<PilotBootstrap>() != null) return;
            new GameObject("OsnaDrive • Bootstrap").AddComponent<PilotBootstrap>();
        }

        string failure;
        void Start()
        {
            try
            {
                Application.targetFrameRate = 60;
                Time.fixedDeltaTime = .02f;
                Time.timeScale = 1;
                Physics.gravity = new Vector3(0, -9.81f, 0);
                PilotData data = PilotData.Load();
                // Use a single physics-driven vehicle camera, never the default scene camera.
                foreach (Camera camera in Object.FindObjectsByType<Camera>(FindObjectsSortMode.None))
                    camera.gameObject.SetActive(false);
                PilotWorld.Build(data);
                LearnerVehicle learner = LearnerVehicle.Create(data.startPosition, Quaternion.LookRotation(data.startForward, Vector3.up));
                PilotGraphics.Install(learner);
                PilotTraining.Create(data, learner);
                Debug.Log($"OsnaDrive native pilot: {data.routeId}, {data.lengthMetres:F0} m, {data.roads.Length} road polygons, {data.buildings.Length} buildings.");
            }
            catch (System.Exception exception)
            {
                failure = exception.Message;
                Debug.LogException(exception);
                Time.timeScale = 0;
            }
        }

        void OnGUI()
        {
            if (failure == null) return;
            GUI.Box(new Rect(20, 20, Mathf.Min(Screen.width - 40, 740), 110), "OsnaDrive could not initialize");
            GUI.Label(new Rect(36, 54, Mathf.Min(Screen.width - 72, 706), 60), failure + "\nCheck Console and the packaged map resources.");
        }
    }
}
