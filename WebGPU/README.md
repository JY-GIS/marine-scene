# 海湾水面 · CesiumJS

海湾、海床和水面运行在同一个官方 Cesium Viewer 中。保留了原生 WebGPU 版本的程序化地形网格、涌浪参数和五个机位。地形、天空和水面均使用 WebGL2 GLSL。

## 本地启动

需要 Node.js 22.17 或更新版本，以及支持 WebGL2 的浏览器。

```powershell
cd 'D:\Coding-Projects\marine-scene\WebGPU'
npm.cmd ci
npm.cmd run dev
```

打开 [http://localhost:5177](http://localhost:5177)。Cesium 安装包和运行时资源由本机服务提供，海湾无需配置 Cesium ion 密钥。

底栏可以切换海湾、贴海、浅滩、水线、潜水镜头，或启动巡游。拖动旋转视角，滚轮沿视线移动，`W A S D` 平移，`Q / E` 升降，`Shift` 加速。设置中可以调整风力、涌浪、云量和画质。

## 场景颜色、深度与镜像

使用公开的 `PostProcessStage` 获取 `colorTexture` 和 `depthTexture`。水面着色器用同一台 Cesium Camera 的投影和深度还原地形位置，求解涌浪交点，并按菲涅耳系数混合镜像与折射。穿越水线时，相机在局部米制坐标内低空插值，通过 `Camera.setView` 更新 Viewer。逐像素的波浪交点决定画面中水上、水下及半浸的部分。

镜像实现固定为官方 CesiumJS **1.146.0**。Cesium 的私有渲染依赖集中在 `src/cesium-passes.js`。该模块使用 `scene.context`、`DrawCommand`、`FramebufferManager`、`PassState`、`ShaderProgram`、`RenderState` 和缓冲对象，在 `scene.preRender` 用镜像矩阵重绘演示的岸壁和程序化天空。镜像绘制与主视图共用网格和材质，镜像裁去海床。主相机始终由 Viewer 持有，镜像无需移动主相机或递归渲染场景。

当前适配器按单一 3D 视锥、常规透视深度和单采样配置工作，关闭了对数深度和 Cesium HDR。主场景与镜像使用 RGBA8 编码线性色彩，最终在水面合成阶段调色。镜像包含此演示显式提交的不透明地形和天空。接入地球、影像、3D Tiles、实体或透明物体后，需要为这些对象另行接入镜像绘制。升级 Cesium 时应先复验颜色、深度和镜像，再运行五镜头回归检查。

## 验证与参考差异

- 最小 Chrome WebGL2 像素读回验证了主场景颜色、深度和镜像纹理。海床在主场景有深度，在镜像中被裁去。镜像缓冲可随分辨率重建并销毁。
- 在 Chrome 和 NVIDIA RTX 4060 Laptop GPU 上检查了五个镜头。普通速度下实测贴海进入半浸、下潜及再上浮，穿水段保持在水面附近。
- 相比文章采用的真实高程和影像，程序化岸壁及沙底更平滑。近岸浪花和水下焦散是近似效果，斜视水面时亮纹和水线偶尔有细条带。屏幕空间折射仅能使用当前可见的海床信息，画面外或被遮住的海床以水体颜色补足。

官方接口与版本说明见 [PostProcessStage](https://cesium.com/learn/cesiumjs/ref-doc/PostProcessStage.html) 和 [CesiumJS 1.146 发布说明](https://github.com/CesiumGS/cesium/releases/tag/1.146)。
