import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../unity/'+p,import.meta.url),'utf8');
test('Unity 6 pilot pins compatible URP package and generates both native presets',()=>{
 const packages=JSON.parse(read('Packages/manifest.json'));
 assert.equal(packages.dependencies['com.unity.render-pipelines.universal'],'17.0.4');
 const setup=read('Assets/OsnaDrive/Editor/PilotGraphicsSetup.cs');
 assert.match(setup,/UniversalRenderPipelineAsset\.Create\(renderer\)/);
 assert.match(setup,/GraphicsSettings\.defaultRenderPipeline = pipeline/);
 assert.match(setup,/QualitySettings\.renderPipeline = pipeline/);
 assert.match(setup,/pipeline\.msaaSampleCount = high \? 4 : 2/);
 assert.match(setup,/pipeline\.renderScale = high \? 1f : \.85f/);
 assert.match(setup,/ScreenSpaceAmbientOcclusion/);
 assert.match(setup,/ColorSpace\.Linear/);
 assert.match(setup,/_NORMALMAP/);
 assert.match(setup,/_EMISSION/);
});
test('daylight post effects affect main camera only and never obscure driving with lens blur',()=>{
 const boot=read('Assets/OsnaDrive/Runtime/PilotBootstrap.cs');
 assert.match(boot,/LearnerVehicle learner = LearnerVehicle\.Create[\s\S]*PilotGraphics\.Install\(learner\)/);
 const graphics=read('Assets/OsnaDrive/Runtime/Graphics/PilotGraphics.cs');
 assert.match(graphics,/Camera camera = Camera\.main/);
 assert.match(graphics,/renderPostProcessing = true/);
 assert.match(graphics,/TonemappingMode\.Neutral/);
 assert.match(graphics,/profile\.Add<Bloom>/);
 assert.doesNotMatch(graphics,/Add<(DepthOfField|MotionBlur|ChromaticAberration)>/);
 assert.match(graphics,/ReflectionProbeRefreshMode\.ViaScripting/);
});
test('texture families are original runtime assets and geometry remains independently testable',()=>{
 const world=read('Assets/OsnaDrive/Runtime/World/PilotWorld.cs');
 assert.match(world,/CitySurfaceTextures/);
 assert.match(world,/_NORMALMAP/);
 const textures=read('Assets/OsnaDrive/Runtime/World/CitySurfaceTextures.cs');
 assert.match(textures,/new Texture2D/);
 assert.match(world,/BoxCollider/);
});
