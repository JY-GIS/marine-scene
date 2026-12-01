import { direction } from './camera.js';
import { createCesiumPasses } from './cesium-passes.js';
import { skyFragment, skyVertex } from './sky-glsl.js';
import { terrainFragment, terrainVertex } from './terrain-glsl.js';
import { buildTerrain } from './terrain.js';
import { waterFragment } from './water-glsl.js';

const qualityProfiles = {
  low: { scale: 0.65, reflection: 0.5, pixels: 1_120_000 },
  standard: { scale: 1, reflection: 0.63, pixels: 2_150_000 },
  high: { scale: 1.35, reflection: 0.8, pixels: 4_150_000 },
};

export function createRenderer(container, onError) {
  const Cesium = globalThis.Cesium;
  if (!Cesium) throw new Error('CesiumJS 加载失败。请先在项目目录安装依赖，再从本机服务打开页面。');
  const { Cartesian2, Cartesian3, Cartesian4, Matrix4, Math: CesiumMath } = Cesium;
  const viewer = new Cesium.Viewer(container, {
    globe: false,
    skyBox: false,
    skyAtmosphere: false,
    scene3DOnly: true,
    sceneModePicker: false,
    animation: false,
    timeline: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    selectionIndicator: false,
    infoBox: false,
    useDefaultRenderLoop: false,
    useBrowserRecommendedResolution: true,
    showRenderLoopErrors: false,
    orderIndependentTranslucency: false,
    msaaSamples: 1,
    contextOptions: { webgl: { antialias: false, alpha: false } },
  });

  const { scene, canvas } = viewer;
  let passes;
  let waterStage;
  const contextLost = () => onError(new Error('WebGL2 上下文已断开。请重新加载页面。'));
  function dispose() {
    if (viewer.isDestroyed()) return;
    canvas.removeEventListener('webglcontextlost', contextLost);
    if (waterStage) scene.postProcessStages.remove(waterStage);
    try {
      passes?.destroy();
    } finally {
      viewer.destroy();
    }
  }

  try {
    if (!canvas.getContext('webgl2')) throw new Error('此演示需要 WebGL2。请检查 Chrome 或 Edge 的硬件加速设置。');
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', '可交互的海湾三维场景');
    canvas.addEventListener('webglcontextlost', contextLost);
    scene.rethrowRenderErrors = true;
    scene.highDynamicRange = false;
    scene.logarithmicDepthBuffer = false;
    scene.farToNearRatio = 1e7;
    scene.postProcessStages.fxaa.enabled = false;
    scene.screenSpaceCameraController.enableInputs = false;

    // Local axes are east, up and south. The anchor places the procedural mesh in ECEF.
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(172.8, -43.72));
    const axes = new Matrix4(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
    const localToWorld = Matrix4.multiply(enu, axes, new Matrix4());
    const seaMirror = Matrix4.fromScale(new Cartesian3(1, -1, 1));
    const localView = new Matrix4();
    const localAxis = new Cartesian3();
    const destination = new Cartesian3();
    const orientation = { direction: new Cartesian3(), up: new Cartesian3() };
    const sun = Cartesian3.normalize(new Cartesian3(-0.62, 0.58, 0.54), new Cartesian3());
    const frame = {
      viewProjection: new Matrix4(), inverseViewProjection: new Matrix4(),
      reflectionProjection: new Matrix4(), inverseReflectionProjection: new Matrix4(),
      eye: new Cartesian3(), reflectionEye: new Cartesian3(),
      viewport: new Cartesian2(), windSun: new Cartesian4(sun.x, sun.y, sun.z, 0),
      time: 0, waves: 0, clouds: 0, reflectionScale: 0.63, renderReflection: true,
    };

    passes = createCesiumPasses(Cesium, scene, {
      terrain: buildTerrain(), shaders: { terrainVertex, terrainFragment, skyVertex, skyFragment }, frame,
    });
    waterStage = scene.postProcessStages.add(new Cesium.PostProcessStage({
      name: 'coastal-water',
      fragmentShader: waterFragment,
      sampleMode: Cesium.PostProcessStageSampleMode.LINEAR,
      uniforms: {
        u_reflection: () => passes.reflectionTexture,
        u_eye: () => frame.eye,
        u_time: () => frame.time,
        u_sunWind: () => frame.windSun,
        u_waves: () => frame.waves,
        u_viewport: () => frame.viewport,
        u_viewProjection: () => frame.viewProjection,
        u_inverseViewProjection: () => frame.inverseViewProjection,
        u_reflectionProjection: () => frame.reflectionProjection,
      },
    }));

    function setCamera({ eye: [x, y, z], yaw, pitch }) {
      const [dx, dy, dz] = direction(yaw, pitch);
      Cartesian3.fromElements(x, y, z, frame.eye);
      Cartesian3.fromElements(x, -y, z, frame.reflectionEye);
      Matrix4.multiplyByPoint(localToWorld, frame.eye, destination);
      Cartesian3.fromElements(dx, dy, dz, localAxis);
      Matrix4.multiplyByPointAsVector(localToWorld, localAxis, orientation.direction);
      Cartesian3.fromElements(-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch), localAxis);
      Matrix4.multiplyByPointAsVector(localToWorld, localAxis, orientation.up);

      const cesiumCamera = viewer.camera;
      cesiumCamera.setView({ destination, orientation });
      const aspect = frame.viewport.x / frame.viewport.y;
      const verticalFov = CesiumMath.toRadians(aspect < 1 ? 68 : 54);
      const frustum = cesiumCamera.frustum;
      frustum.aspectRatio = aspect;
      frustum.fov = aspect < 1 ? verticalFov : 2 * Math.atan(Math.tan(verticalFov / 2) * aspect);
      frustum.near = 0.14;
      frustum.far = 3650;
      Matrix4.multiply(cesiumCamera.viewMatrix, localToWorld, localView);
      Matrix4.multiply(frustum.projectionMatrix, localView, frame.viewProjection);
      Matrix4.inverse(frame.viewProjection, frame.inverseViewProjection);
      Matrix4.multiply(frame.viewProjection, seaMirror, frame.reflectionProjection);
      Matrix4.inverse(frame.reflectionProjection, frame.inverseReflectionProjection);
    }

    return {
      canvas,
      render(camera, settings, time) {
        const profile = qualityProfiles[settings.quality];
        const area = Math.max(1, container.clientWidth * container.clientHeight);
        const scale = Math.min(profile.scale * Math.min(window.devicePixelRatio || 1, 1.65), Math.sqrt(profile.pixels / area));
        if (viewer.resolutionScale !== scale) viewer.resolutionScale = scale;
        viewer.resize();
        if (!canvas.width || !canvas.height) return false;

        frame.viewport.x = canvas.width;
        frame.viewport.y = canvas.height;
        frame.time = time;
        frame.windSun.w = settings.wind;
        frame.waves = settings.waves;
        frame.clouds = settings.clouds;
        frame.reflectionScale = profile.reflection;
        // Maximum supported crest is 1.15 m, so a deeper eye cannot see the air-side mirror.
        frame.renderReflection = camera.eye[1] > -1.2;
        setCamera(camera);
        viewer.render();
        return waterStage.ready;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
