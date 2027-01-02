using UnityEngine;

namespace OsnaDrive
{
    /// <summary>Interpolated follow camera and left-hand-drive cockpit view, with building collision avoidance.</summary>
    [DefaultExecutionOrder(100)]
    internal sealed class DriveCamera : MonoBehaviour
    {
        LearnerVehicle vehicle;
        VehicleAppearance appearance;
        Camera view;
        bool cockpit;
        int glance;
        float glanceYaw;
        internal int LookDirection => cockpit && Mathf.Abs(glanceYaw)>35f ? (int)Mathf.Sign(glanceYaw) : 0;
        internal void SetGlance(int direction){glance=direction;}
        Vector3 velocity;
        readonly RaycastHit[] obstacles = new RaycastHit[48];

        internal static DriveCamera Create(LearnerVehicle car,VehicleAppearance visual)
        {
            // Reuse a scene camera if present, avoiding a second AudioListener.
            var cam = Camera.main;
            if(cam == null)
            {
                var go=new GameObject("Driving camera");go.tag="MainCamera";
                cam=go.AddComponent<Camera>();
            }
            cam.transform.SetParent(null,true);
            cam.nearClipPlane=.065f; cam.farClipPlane=1600f;cam.fieldOfView=61f;
            cam.allowHDR=true;cam.allowMSAA=true;
            if(cam.GetComponent<AudioListener>()==null && Object.FindFirstObjectByType<AudioListener>()==null)
                cam.gameObject.AddComponent<AudioListener>();
            var follow=cam.gameObject.AddComponent<DriveCamera>();
            follow.vehicle=car;follow.appearance=visual;follow.view=cam;follow.Snap();return follow;
        }
        internal void ToggleView()
        {
            cockpit=!cockpit;
            appearance.SetCockpit(cockpit);
            view.fieldOfView=cockpit?72f:61f;
            Snap();
        }
        internal void Snap() {velocity=Vector3.zero;glanceYaw=0;Place(true);}
        void LateUpdate() {if(vehicle!=null) Place(false);}
        void Place(bool snap)
        {
            if(vehicle==null)return;
            var car=vehicle.transform;
            if(cockpit)
            {
                glanceYaw=Mathf.MoveTowards(glanceYaw,glance*78f,220f*Time.deltaTime);
                transform.SetPositionAndRotation(car.TransformPoint(new Vector3(-.37f,1.31f,.29f)),car.rotation*Quaternion.Euler(1.7f,glanceYaw,0));
                return;
            }
            // Use heading rather than body roll for comfortable driving-school camera.
            var forward=Vector3.ProjectOnPlane(car.forward,Vector3.up).normalized;
            if(forward.sqrMagnitude < .01f) forward=Vector3.forward;
            var pivot=car.position+Vector3.up*1.35f;
            var desired=pivot-forward*6.4f+Vector3.up*2.15f;
            desired=AvoidWalls(pivot,desired);
            var position=snap?desired:Vector3.SmoothDamp(transform.position,desired,ref velocity,.13f,50f,Time.deltaTime);
            position=AvoidWalls(pivot,position);
            var target=pivot+forward*3f;
            var rotation=Quaternion.LookRotation(target-position,Vector3.up);
            transform.SetPositionAndRotation(position,snap?rotation:Quaternion.Slerp(transform.rotation,rotation,1f-Mathf.Exp(-11f*Time.deltaTime)));
        }
        Vector3 AvoidWalls(Vector3 pivot,Vector3 desired)
        {
            var delta=desired-pivot;float length=delta.magnitude;
            if(length<.1f)return desired;
            var direction=delta/length;
            int count=Physics.SphereCastNonAlloc(pivot,.18f,direction,obstacles,length,Physics.DefaultRaycastLayers,QueryTriggerInteraction.Ignore);
            for(int i=0;i<count;i++)
            {
                var hit=obstacles[i];
                if(hit.collider==null || hit.collider.transform.IsChildOf(vehicle.transform)) continue;
                length=Mathf.Min(length,Mathf.Max(.12f,hit.distance-.12f));
            }
            return pivot+direction*length;
        }
    }
}
