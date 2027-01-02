using UnityEngine;

namespace OsnaDrive
{
    public sealed class TrainingCollisionSensor : MonoBehaviour
    {
        public PilotTraining Training {get;set;}
        void OnCollisionEnter(Collision collision) { if(Training!=null)Training.TrafficContact(collision.collider.GetComponentInParent<TrainingTraffic>(),collision.relativeVelocity.magnitude); }
    }
}
