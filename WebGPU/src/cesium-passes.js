// The renderer types used here are internal to official CesiumJS 1.146.0.
// The reflection replays only our opaque terrain and sky in the same WebGL2 context.
// It does not re-enter Scene.render, write the Scene framebuffer, or move the Viewer camera.
const pinnedVersion = '1.146.0';

export function createCesiumPasses(Cesium, scene, { terrain, shaders, frame }) {
  if (Cesium.VERSION !== pinnedVersion) {
    throw new Error(`镜像渲染需要 CesiumJS ${pinnedVersion}，当前版本为 ${Cesium.VERSION}。`);
  }
  const context = scene.context;
  if (!context.webgl2 || !context.depthTexture) {
    throw new Error('水面效果需要支持深度纹理的 WebGL2。');
  }

  const {
    BoundingRectangle, Buffer, BufferUsage, ClearCommand, Color, ComponentDatatype, DepthFunction,
    DrawCommand, FramebufferManager, IndexDatatype, Pass, PassState, RenderState, Sampler,
    ShaderProgram, TextureMagnificationFilter, TextureMinificationFilter, VertexArray,
  } = Cesium;
  const reflection = new FramebufferManager({ depth: true, supportsDepthTexture: true });
  const reflectionPass = new PassState(context);
  const viewport = new BoundingRectangle(0, 0, 0, 0);
  reflectionPass.viewport = viewport;
  const reflectionClear = new ClearCommand({ color: Color.BLACK, depth: 1.0 });
  const reflectionSampler = new Sampler({
    minificationFilter: TextureMinificationFilter.LINEAR,
    magnificationFilter: TextureMagnificationFilter.LINEAR,
  });
  const terrainStateOptions = { depthTest: { enabled: true }, depthMask: true };
  const skyStateOptions = { depthTest: { enabled: true, func: DepthFunction.LESS_OR_EQUAL }, depthMask: false };
  const terrainState = RenderState.fromCache(terrainStateOptions);
  const skyState = RenderState.fromCache(skyStateOptions);
  const disposable = [];
  let removeMirrorListener;
  let destroyed = false;

  function track(resource) {
    disposable.push(resource);
    return resource;
  }

  function vertexBuffer(array) {
    return track(Buffer.createVertexBuffer({ context, typedArray: array, usage: BufferUsage.STATIC_DRAW }));
  }

  function shaderProgram(vertexShaderSource, fragmentShaderSource, attributeLocations) {
    return track(ShaderProgram.fromCache({ context, vertexShaderSource, fragmentShaderSource, attributeLocations }));
  }

  function uniforms(mirrored) {
    return {
      u_viewProjection: () => mirrored ? frame.reflectionProjection : frame.viewProjection,
      u_inverseViewProjection: () => mirrored ? frame.inverseReflectionProjection : frame.inverseViewProjection,
      u_eye: () => mirrored ? frame.reflectionEye : frame.eye,
      u_time: () => frame.time,
      u_sunWind: () => frame.windSun,
      u_clouds: () => frame.clouds,
      u_clip: () => mirrored ? 1 : 0,
    };
  }

  function release() {
    if (destroyed) return;
    destroyed = true;
    removeMirrorListener?.();
    reflection.destroy();
    for (let index = disposable.length - 1; index >= 0; index--) {
      const resource = disposable[index];
      if (!resource.isDestroyed()) resource.destroy();
    }
    RenderState.removeFromCache(terrainStateOptions);
    RenderState.removeFromCache(skyStateOptions);
  }

  try {
    const coastVertices = vertexBuffer(terrain.vertices);
    const coastIndices = track(Buffer.createIndexBuffer({
      context, typedArray: terrain.indices, usage: BufferUsage.STATIC_DRAW, indexDatatype: IndexDatatype.UNSIGNED_INT,
    }));
    const terrainArray = track(new VertexArray({
      context,
      indexBuffer: coastIndices,
      attributes: [0, 1].map(index => ({
        index, vertexBuffer: coastVertices, componentsPerAttribute: 3, componentDatatype: ComponentDatatype.FLOAT,
        offsetInBytes: index * 12, strideInBytes: 24,
      })),
    }));
    const skyVertices = vertexBuffer(new Float32Array([-1, -1, 3, -1, -1, 3]));
    const skyArray = track(new VertexArray({
      context,
      attributes: [{
        index: 0, vertexBuffer: skyVertices, componentsPerAttribute: 2, componentDatatype: ComponentDatatype.FLOAT,
      }],
    }));
    const terrainProgram = shaderProgram(shaders.terrainVertex, shaders.terrainFragment, { a_position: 0, a_normal: 1 });
    const skyProgram = shaderProgram(shaders.skyVertex, shaders.skyFragment, { a_position: 0 });

    function commands(mirrored) {
      const common = { uniformMap: uniforms(mirrored), cull: false, pass: Pass.OPAQUE };
      return [
        new DrawCommand({ ...common, vertexArray: terrainArray, shaderProgram: terrainProgram, renderState: terrainState }),
        new DrawCommand({ ...common, vertexArray: skyArray, shaderProgram: skyProgram, renderState: skyState }),
      ];
    }

    const mainCommands = commands(false);
    const reflectedCommands = commands(true);
    const primitive = {
      update(frameState) {
        if (frameState.passes.render) frameState.commandList.push(...mainCommands);
      },
      isDestroyed: () => destroyed,
      destroy: release,
    };

    function renderReflection() {
      if (!frame.renderReflection) return;
      const width = Math.max(1, Math.round(scene.drawingBufferWidth * frame.reflectionScale));
      const height = Math.max(1, Math.round(scene.drawingBufferHeight * frame.reflectionScale));
      if (width !== viewport.width || height !== viewport.height) {
        reflection.update(context, width, height);
        reflection.getColorTexture(0).sampler = reflectionSampler;
        reflectionPass.framebuffer = reflection.framebuffer;
        viewport.width = width;
        viewport.height = height;
      }
      reflectionClear.execute(context, reflectionPass);
      for (const command of reflectedCommands) command.execute(context, reflectionPass);
    }

    removeMirrorListener = scene.preRender.addEventListener(renderReflection);
    scene.primitives.add(primitive);

    return {
      get reflectionTexture() {
        return reflection.getColorTexture(0) ?? context.defaultTexture;
      },
      destroy() {
        if (!destroyed && !scene.isDestroyed()) scene.primitives.remove(primitive);
        release();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
