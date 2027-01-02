using System;
using System.IO;
using System.IO.Compression;
using UnityEngine;

namespace OsnaDrive
{
    [Serializable] public sealed class PilotPolygon { public Vector3[] vertices; public string kind; public bool estimated; }
    [Serializable] public sealed class PilotBuilding { public string id; public bool official; public float height; public Vector3[] footprint; public PilotPolygon[] surfaces; }
    [Serializable] public sealed class PilotSegment
    {
        public float fromM, toM, widthM, limitKmh;
        public int laneCount;
        public float[] separatorOffsets;
        public bool widthMapped, speedMapped, matched;
        public string name;
    }
    [Serializable] public sealed class PilotHazard
    {
        public string id, kind;
        public Vector3 position, stopPosition;
        public bool mapped, simulatedTiming;
    }
    [Serializable] public sealed class PilotData
    {
        public int schema;
        public string city, routeId, attribution, roadDeckStatus, sourceJson;
        public float lengthMetres;
        public double originLatitude, originLongitude;
        public Vector3[] route;
        public Vector3 startPosition, startForward;
        public PilotSegment[] segments;
        public PilotPolygon[] roads, curbs, paths;
        public PilotBuilding[] buildings;
        public PilotHazard[] hazards;

        public static PilotData Load()
        {
            TextAsset[] chunks = Resources.LoadAll<TextAsset>("OsnaDrive/Pilot");
            Array.Sort(chunks, (a, b) => string.CompareOrdinal(a.name, b.name));
            if (chunks.Length == 0) throw new InvalidDataException("Pilot map resources are missing.");
            using (var buffer = new MemoryStream())
            {
                for (int i = 0; i < chunks.Length; i++)
                {
                    if (chunks[i].name != "pilot-" + i.ToString("D3")) throw new InvalidDataException("Unexpected map chunk order or missing chunk.");
                    byte[] bytes = chunks[i].bytes;
                    buffer.Write(bytes, 0, bytes.Length);
                }
                buffer.Position = 0;
                using (var gzip = new GZipStream(buffer, CompressionMode.Decompress))
                using (var reader = new StreamReader(gzip))
                {
                    var data = JsonUtility.FromJson<PilotData>(reader.ReadToEnd());
                    if (data == null || data.schema != 1 || data.route == null || data.route.Length < 2 ||
                        data.roads == null || data.roads.Length == 0 || data.segments == null || data.buildings == null ||
                        data.hazards == null || data.curbs == null || data.paths == null || data.startForward.sqrMagnitude < .5f)
                        throw new InvalidDataException("Invalid OsnaDrive map schema.");
                    return data;
                }
            }
        }
    }
}
