using UnityEngine;

namespace OsnaDrive
{
    /// <summary>A scale-model front-wheel-drive learner hatchback. All driving forces come from PhysX WheelColliders.</summary>
    [DisallowMultipleComponent, RequireComponent(typeof(Rigidbody))]
    public sealed class LearnerVehicle : MonoBehaviour
    {
        public const float MassKg = 1320f;
        public const float WheelRadiusM = 0.31f;
        public const float WheelbaseM = 2.64f;
        public const float TrackM = 1.56f;
        public const float SuspensionTravelM = 0.22f;
        const float MaxWheelTorqueNm = 840f; // per driven wheel, after gearbox/final drive
        const float ServiceBrakeNm = 1850f;
        const float MaxSpeedMps = 33.3f;
        const float MaxReverseMps = 5.55f;
        const float ShiftThresholdMps = 0.22f;
        const float SpawnClearanceM = 0.04f;

        readonly WheelCollider[] wheels = new WheelCollider[4];
        readonly Transform[] wheelModels = new Transform[4];
        Rigidbody body;
        VehicleAppearance appearance;
        float inputSteer, inputDrive, steerAngle;
        bool inputBrake, indicatorTurned;
        DriveCamera driveCamera;

        public float SpeedKmh => body == null ? 0f : Vector3.ProjectOnPlane(body.linearVelocity, Vector3.up).magnitude * 3.6f;
        public float ForwardSpeedKmh => body == null ? 0f : Vector3.Dot(body.linearVelocity, transform.forward) * 3.6f;
        public bool IsGrounded
        {
            get { int count = 0; foreach (var wheel in wheels) if (wheel != null && wheel.isGrounded) ++count; return count >= 2; }
        }
        public int Indicator { get; private set; }
        public bool BrakePressed { get; private set; }
        public bool InputEnabled { get; set; } = true;
        public int Gear { get; private set; } = 1;
        public int LookDirection => driveCamera != null ? driveCamera.LookDirection : 0;
        public int CollisionCount { get; private set; }
        public float LastCollisionMps { get; private set; }

        /// <param name="position">Ground level at axle midpoint, not vehicle mesh centre.</param>
        public static LearnerVehicle Create(Vector3 position, Quaternion rotation)
        {
            var go = new GameObject("Learner hatchback");
            go.transform.SetPositionAndRotation(position + rotation * Vector3.up * SpawnClearanceM, rotation);
            var car = go.AddComponent<LearnerVehicle>();
            car.Build();
            return car;
        }

        void Build()
        {
            body = GetComponent<Rigidbody>();
            body.mass = MassKg;
            body.centerOfMass = new Vector3(0, 0.49f, 0.13f);
            body.interpolation = RigidbodyInterpolation.Interpolate;
            body.collisionDetectionMode = CollisionDetectionMode.ContinuousDynamic;
            body.linearDamping = 0.025f;
            body.angularDamping = 0.38f;
            // Physics hull avoids tire penetration and never uses visual mesh colliders.
            var lower = gameObject.AddComponent<BoxCollider>();
            lower.center = new Vector3(0, 0.59f, 0); lower.size = new Vector3(1.63f, 0.56f, 3.91f);
            var cabin = gameObject.AddComponent<BoxCollider>();
            cabin.center = new Vector3(0, 1.13f, -0.22f); cabin.size = new Vector3(1.35f, 0.57f, 1.88f);

            appearance = new VehicleAppearance(transform);
            for (int i = 0; i < 4; i++)
            {
                bool front = i < 2, left = i % 2 == 0;
                var wheel = new GameObject((front ? "Front " : "Rear ") + (left ? "left" : "right") + " wheel collider");
                wheel.transform.SetParent(transform, false);
                // At half travel the centre is at radius above road. Static suspension will settle under load.
                wheel.transform.localPosition = new Vector3((left ? -1 : 1) * TrackM * 0.5f,
                    WheelRadiusM + SuspensionTravelM * 0.5f, (front ? 1 : -1) * WheelbaseM * 0.5f);
                var wc = wheel.AddComponent<WheelCollider>();
                wc.radius = WheelRadiusM;
                wc.mass = 21f;
                wc.wheelDampingRate = 0.45f;
                wc.suspensionDistance = SuspensionTravelM;
                wc.forceAppPointDistance = 0.10f;
                wc.suspensionSpring = new JointSpring { spring = front ? 38000f : 34000f, damper = 4600f, targetPosition = 0.20f };
                wc.forwardFriction = Friction(0.35f, 1.0f, 0.8f, 0.75f, 1.10f);
                wc.sidewaysFriction = Friction(0.22f, 1.0f, 0.60f, 0.72f, 1.06f);
                wheels[i] = wc;
                wheelModels[i] = appearance.MakeWheel(i);
            }
            // Wheel sprung masses are distributed from the Rigidbody centre of mass.
            wheels[0].ConfigureVehicleSubsteps(5f, 8, 4);
            wheels[0].ResetSprungMasses();
            driveCamera = DriveCamera.Create(this, appearance);
            UpdateWheelModels();
        }

        static WheelFrictionCurve Friction(float es,float ev,float aslip,float av,float stiffness) => new WheelFrictionCurve
            { extremumSlip=es, extremumValue=ev, asymptoteSlip=aslip, asymptoteValue=av, stiffness=stiffness };

        void Update()
        {
            if (!InputEnabled) { inputSteer = 0; inputDrive = 0; inputBrake = true; driveCamera?.SetGlance(0); return; }
            inputDrive = (Held(KeyCode.W, KeyCode.UpArrow) ? 1 : 0) - (Held(KeyCode.S, KeyCode.DownArrow) ? 1 : 0);
            inputSteer = (Held(KeyCode.D, KeyCode.RightArrow) ? 1 : 0) - (Held(KeyCode.A, KeyCode.LeftArrow) ? 1 : 0);
            inputBrake = Input.GetKey(KeyCode.Space);
            if (Input.GetKeyDown(KeyCode.Q)) ToggleIndicator(-1);
            if (Input.GetKeyDown(KeyCode.E)) ToggleIndicator(1);
            if (Input.GetKeyDown(KeyCode.C) && driveCamera != null) driveCamera.ToggleView();
            if (Input.GetKeyDown(KeyCode.M)) appearance?.ToggleMirrorFeeds();
            if (driveCamera != null) driveCamera.SetGlance((Input.GetKey(KeyCode.X) ? 1 : 0) - (Input.GetKey(KeyCode.Z) ? 1 : 0));
            if (Indicator != 0)
            {
                if (steerAngle * Indicator > 15f) indicatorTurned = true;
                if (indicatorTurned && Mathf.Abs(steerAngle) < 3f) ToggleIndicator(Indicator);
            }
        }

        static bool Held(KeyCode a, KeyCode b) => Input.GetKey(a) || Input.GetKey(b);
        void ToggleIndicator(int direction) { Indicator = Indicator == direction ? 0 : direction; indicatorTurned = false; }

        void FixedUpdate()
        {
            if (body == null || wheels[0] == null) return;
            float forward = Vector3.Dot(body.linearVelocity, transform.forward);
            float speed = Mathf.Abs(forward);
            float desiredAngle = inputSteer * Mathf.Lerp(33f, 9f, Mathf.InverseLerp(2f, 24f, speed));
            steerAngle = Mathf.MoveTowards(steerAngle, desiredAngle, (Mathf.Abs(inputSteer) > .01f ? 105f : 130f) * Time.fixedDeltaTime);
            SteerAckermann(steerAngle);

            bool directionChange = inputDrive != 0 && Mathf.Sign(inputDrive) != Mathf.Sign(forward) && speed > ShiftThresholdMps;
            BrakePressed = inputBrake || directionChange || !InputEnabled;
            if (!BrakePressed && inputDrive != 0 && speed <= ShiftThresholdMps) Gear = inputDrive > 0 ? 1 : -1;
            float throttle = BrakePressed ? 0 : Mathf.Abs(inputDrive);
            float allowedSpeed = Gear > 0 ? MaxSpeedMps : MaxReverseMps;
            float torqueCurve = Mathf.Lerp(1f, 0.44f, Mathf.InverseLerp(7f, allowedSpeed, speed));
            float limiter = 1f - Mathf.InverseLerp(allowedSpeed * 0.9f, allowedSpeed, speed);
            float engineTorque = throttle * Gear * MaxWheelTorqueNm * torqueCurve * limiter;
            float brake = BrakePressed ? ServiceBrakeNm : throttle < 0.01f ? (speed < 0.20f ? 270f : 24f) : 0f;
            for (int i = 0; i < wheels.Length; i++)
            {
                var wc = wheels[i];
                float torque = i < 2 ? engineTorque : 0;
                // Limit wheelspin and lockup in contact rather than teleporting or clamping vehicle velocity.
                float brakeScale = 1f;
                if (wc.GetGroundHit(out WheelHit hit))
                {
                    if (Mathf.Abs(hit.forwardSlip) > 0.42f && speed > 1f) torque *= 0.48f;
                    if (BrakePressed && speed > 2.5f && Mathf.Abs(hit.forwardSlip) > 0.48f) brakeScale = 0.55f;
                }
                wc.motorTorque = torque;
                wc.brakeTorque = brake * brakeScale * (i < 2 ? 1f : .76f);
            }
            AntiRoll(wheels[0], wheels[1], 6300f);
            AntiRoll(wheels[2], wheels[3], 5000f);
            // Aerodynamic drag in metres/seconds (CdA approximately 0.66 m²).
            var velocity = body.linearVelocity;
            var horizontal = Vector3.ProjectOnPlane(velocity, Vector3.up);
            body.AddForce(-0.404f * horizontal.magnitude * horizontal, ForceMode.Force);
        }

        void SteerAckermann(float angle)
        {
            if (Mathf.Abs(angle) < 0.01f) { wheels[0].steerAngle = wheels[1].steerAngle = 0; return; }
            float radius = WheelbaseM / Mathf.Tan(Mathf.Abs(angle) * Mathf.Deg2Rad);
            float inner = Mathf.Atan(WheelbaseM / Mathf.Max(.1f, radius - TrackM / 2)) * Mathf.Rad2Deg;
            float outer = Mathf.Atan(WheelbaseM / (radius + TrackM / 2)) * Mathf.Rad2Deg;
            wheels[0].steerAngle = angle > 0 ? outer : -inner;
            wheels[1].steerAngle = angle > 0 ? inner : -outer;
        }

        void AntiRoll(WheelCollider left, WheelCollider right, float stiffness)
        {
            bool groundL = left.GetGroundHit(out WheelHit l);
            bool groundR = right.GetGroundHit(out WheelHit r);
            float travelL = groundL ? Mathf.Clamp01((-left.transform.InverseTransformPoint(l.point).y - left.radius) / left.suspensionDistance) : 1f;
            float travelR = groundR ? Mathf.Clamp01((-right.transform.InverseTransformPoint(r.point).y - right.radius) / right.suspensionDistance) : 1f;
            float force = (travelL - travelR) * stiffness;
            if (groundL) body.AddForceAtPosition(left.transform.up * -force, left.transform.position);
            if (groundR) body.AddForceAtPosition(right.transform.up * force, right.transform.position);
        }

        void LateUpdate()
        {
            UpdateWheelModels();
            appearance?.SetLights(BrakePressed, Indicator, Mathf.Repeat(Time.time * 1.5f, 1f) < 0.5f, Gear < 0);
            appearance?.SetDashboard(SpeedKmh,steerAngle);
        }

        void UpdateWheelModels()
        {
            for (int i = 0; i < wheels.Length; i++)
                if (wheels[i] != null && wheelModels[i] != null)
                {
                    wheels[i].GetWorldPose(out Vector3 position, out Quaternion rotation);
                    wheelModels[i].SetPositionAndRotation(position, rotation);
                }
        }
        public void ResetPose(Vector3 position, Quaternion rotation)
        {
            if (body == null) return;
            body.position = position + rotation * Vector3.up * SpawnClearanceM;
            body.rotation = rotation;
            body.linearVelocity = Vector3.zero; body.angularVelocity = Vector3.zero;
            steerAngle = inputDrive = inputSteer = 0;
            inputBrake = false; BrakePressed = false; Gear = 1; Indicator = 0; indicatorTurned = false;
            foreach (var wc in wheels) { wc.motorTorque = 0; wc.steerAngle = 0; wc.brakeTorque = ServiceBrakeNm; }
            CollisionCount = 0; LastCollisionMps = 0;
            body.WakeUp();
            Physics.SyncTransforms();
            driveCamera?.SetGlance(0);
            driveCamera?.Snap();
            UpdateWheelModels();
        }
        void OnDestroy() { appearance?.Dispose(); }
        void OnCollisionEnter(Collision collision)
        {
            float severity = collision.relativeVelocity.magnitude;
            // Normal static settling or very gentle contact is not a crash.
            if (severity > 1.4f) { CollisionCount++; LastCollisionMps = severity; }
        }
    }
}
