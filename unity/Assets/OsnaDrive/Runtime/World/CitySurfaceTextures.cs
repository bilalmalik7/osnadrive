using System.Collections.Generic;
using UnityEngine;

namespace OsnaDrive
{
    /// <summary>
    /// Original, seamlessly repeating surface finishes: visual material samples,
    /// not imagery/measurements of any individual Osnabrück street or building.
    /// Texture coordinates are in metres in PilotWorld and each material chooses
    /// its physical repeat scale. A shared small atlas family limits memory.
    /// </summary>
    internal static class CitySurfaceTextures
    {
        internal enum Finish { Asphalt, Concrete, Paving, Brick, Plaster, Stone, RoofTile, RoofMembrane, Terrain, Paint }
        internal sealed class Maps
        {
            public Texture2D Albedo, Normal;
        }

        const int Size = 256;
        static readonly Dictionary<Finish, Maps> cache = new Dictionary<Finish, Maps>();

        internal static Maps Get(Finish finish)
        {
            if(cache.TryGetValue(finish,out var found) && found.Albedo != null && found.Normal != null) return found;
            int seed=1117+(int)finish*419;
            var heights=new float[Size*Size];
            var albedo=new Color32[heights.Length];
            for(int y=0;y<Size;y++)
            for(int x=0;x<Size;x++)
            {
                float u=(x+.5f)/Size,v=(y+.5f)/Size;
                Sample(finish,u,v,seed,out float tone,out float height);
                int i=y*Size+x;
                heights[i]=height;
                byte value=(byte)Mathf.RoundToInt(Mathf.Clamp01(tone)*255f);
                albedo[i]=new Color32(value,value,value,255);
            }

            var normals=new Color32[heights.Length];
            for(int y=0;y<Size;y++)
            for(int x=0;x<Size;x++)
            {
                float gx=(heights[y*Size+(x+1)%Size]-heights[y*Size+(x+Size-1)%Size])*1.15f;
                float gy=(heights[((y+1)%Size)*Size+x]-heights[((y+Size-1)%Size)*Size+x])*1.15f;
                Vector3 n=new Vector3(-gx,-gy,1f).normalized;
                normals[y*Size+x]=new Color32(Encode(n.x),Encode(n.y),Encode(n.z),255);
            }

            // Albedo is a neutral grayscale *linear multiplier*, not an
            // sRGB photograph. RGB normal stores XY directly with alpha 1
            // for Unity's RGB / RG-or-AG normal unpacking paths.
            var result=new Maps
            {
                Albedo=Texture(finish+" albedo",albedo),
                Normal=Texture(finish+" tangent normal",normals)
            };
            cache[finish]=result;
            return result;
        }

        static byte Encode(float x)=>(byte)Mathf.RoundToInt((x*.5f+.5f)*255f);
        static Texture2D Texture(string name,Color32[] pixels)
        {
            var texture=new Texture2D(Size,Size,TextureFormat.RGBA32,true,true)
            {
                name=name, wrapMode=TextureWrapMode.Repeat,
                filterMode=FilterMode.Trilinear, anisoLevel=8
            };
            texture.SetPixels32(pixels);
            texture.Apply(true,true);
            return texture;
        }

        static void Sample(Finish finish,float u,float v,int seed,out float tone,out float height)
        {
            float broad=Noise(u,v,4,seed), mid=Noise(u,v,16,seed+23), fine=Noise(u,v,96,seed+79);
            switch(finish)
            {
                case Finish.Asphalt:
                {
                    float grit=Noise(u,v,64,seed+155);
                    float aggregate=Mathf.SmoothStep(0f,1f,Mathf.InverseLerp(.48f,.87f,grit));
                    tone=.78f+.10f*broad+.075f*mid+.055f*fine+.045f*aggregate;
                    height=.24f+.10f*mid+.18f*aggregate+.14f*fine;
                    break;
                }
                case Finish.Concrete:
                    Blocks(u,v,2,2,false,.035f,seed,out float cb,out float cshade);
                    tone=Mathf.Lerp(.70f,.92f+.035f*broad+.025f*fine+cshade*.025f,cb);
                    height=.08f+.23f*cb+.065f*fine;
                    break;
                case Finish.Paving:
                    Blocks(u,v,4,6,true,.055f,seed,out float pb,out float pshade);
                    tone=Mathf.Lerp(.55f,.81f+.07f*pshade+.06f*mid+.045f*fine,pb);
                    height=.06f+.40f*pb+.065f*fine;
                    break;
                case Finish.Brick:
                    Blocks(u,v,4,12,true,.070f,seed,out float bb,out float bshade);
                    // Recessed mortar joints are a neutral multiplier as all
                    // masonry styles have tint selected by the building palette.
                    tone=Mathf.Lerp(.63f,.78f+.13f*bshade+.07f*mid+.035f*fine,bb);
                    height=.035f+.45f*bb+.10f*fine;
                    break;
                case Finish.Stone:
                    Blocks(u,v,2,4,true,.035f,seed,out float sb,out float sshade);
                    tone=Mathf.Lerp(.65f,.83f+.08f*sshade+.07f*mid+.04f*fine,sb);
                    height=.09f+.29f*sb+.075f*fine;
                    break;
                case Finish.RoofTile:
                    Blocks(u,v,5,4,true,.035f,seed,out float rb,out float rshade);
                    float roll=.5f+.5f*Mathf.Cos(Mathf.Repeat(u*5f+Mathf.Floor(v*4f)*.5f,1f)*Mathf.PI*2f);
                    tone=Mathf.Lerp(.55f,.75f+.09f*rshade+.10f*roll+.06f*mid,rb);
                    height=.03f+.25f*rb+.20f*roll*rb+.07f*fine;
                    break;
                case Finish.RoofMembrane:
                    tone=.84f+.08f*broad+.045f*mid+.035f*fine;
                    height=.18f+.07f*mid+.07f*fine;
                    break;
                case Finish.Terrain:
                    tone=.70f+.17f*broad+.08f*mid+.05f*fine;
                    height=.12f+.18f*mid+.10f*fine;
                    break;
                case Finish.Paint:
                    // Light aggregate shows through the lane guide paint; no
                    // fake road cracks or invented regulatory paint.
                    tone=.88f+.07f*fine+.05f*mid;
                    height=.18f+.08f*fine;
                    break;
                default: // plaster
                    tone=.87f+.07f*broad+.035f*mid+.025f*fine;
                    height=.13f+.075f*mid+.09f*fine;
                    break;
            }
        }

        static void Blocks(float u,float v,int columns,int rows,bool stagger,float seam,int seed,out float bevel,out float shade)
        {
            float row=v*rows;
            int y=Mathf.FloorToInt(row);
            float col=u*columns+(stagger && (y&1)==1?.5f:0f);
            int x=Mathf.FloorToInt(col);
            float fx=col-x,fy=row-y;
            float edge=Mathf.Min(Mathf.Min(fx,1f-fx),Mathf.Min(fy,1f-fy));
            bevel=Mathf.SmoothStep(0f,1f,Mathf.InverseLerp(seam*.38f,seam*1.35f,edge));
            shade=Hash(Mod(x,columns),Mod(y,rows),seed);
        }

        static float Noise(float u,float v,int cells,int seed)
        {
            float x=u*cells,y=v*cells;
            int xi=Mathf.FloorToInt(x),yi=Mathf.FloorToInt(y);
            float dx=x-xi,dy=y-yi;
            dx=dx*dx*(3f-2f*dx);dy=dy*dy*(3f-2f*dy);
            float a=Hash(Mod(xi,cells),Mod(yi,cells),seed);
            float b=Hash(Mod(xi+1,cells),Mod(yi,cells),seed);
            float c=Hash(Mod(xi,cells),Mod(yi+1,cells),seed);
            float d=Hash(Mod(xi+1,cells),Mod(yi+1,cells),seed);
            return Mathf.Lerp(Mathf.Lerp(a,b,dx),Mathf.Lerp(c,d,dx),dy);
        }

        static int Mod(int x,int n)=>(x%n+n)%n;
        static float Hash(int x,int y,int seed)
        {
            unchecked
            {
                uint h=(uint)(x*73856093 ^ y*19349663 ^ seed*83492791);
                h^=h>>16; h*=0x7feb352du; h^=h>>15; h*=0x846ca68bu; h^=h>>16;
                return (h&0xffffffu)/16777215f;
            }
        }
    }
}
