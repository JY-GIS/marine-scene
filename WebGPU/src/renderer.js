import { cameraMatrices } from './camera.js';
import { buildTerrain } from './terrain.js';
import { terrainShader } from './terrain-shader.js';
import { skyShader } from './sky-shader.js';
import { waterShader } from './water-shader.js';

const uniformSource = /* wgsl */ `
struct Scene {
  viewProjection: mat4x4<f32>,
  reflectionProjection: mat4x4<f32>,
  inverseViewProjection: mat4x4<f32>,
  eyeTime: vec4<f32>,
  sunWind: vec4<f32>,
  viewport: vec4<f32>,
  options: vec4<f32>,
};
@group(0) @binding(0) var<uniform> scene: Scene;
`;

const hdrFormat = 'rgba16float';
const depthFormat = 'depth32float';
const sunlight = [-0.62, 0.58, 0.54];
const sun = sunlight.map(component => component / Math.hypot(...sunlight));
const qualityProfiles = {
  low: { scale: 0.65, reflection: 0.5, pixels: 1_120_000 },
  standard: { scale: 1, reflection: 0.63, pixels: 2_150_000 },
  high: { scale: 1.35, reflection: 0.8, pixels: 4_150_000 },
};

async function shaderModule(device, label, code) {
  const module = device.createShaderModule({ label, code: uniformSource + code });
  const { messages } = await module.getCompilationInfo();
  const errors = messages.filter(message => message.type === 'error');
  if (errors.length) {
    throw new Error(`${label}\n${errors.map(({ lineNum, message }) => `${lineNum}: ${message}`).join('\n')}`);
  }
  return module;
}

function upload(device, label, array, usage) {
  const buffer = device.createBuffer({ label, size: array.byteLength, usage, mappedAtCreation: true });
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  buffer.unmap();
  return buffer;
}

export async function createRenderer(canvas, onError) {
  if (!navigator.gpu) throw new Error('当前浏览器未提供 WebGPU。请通过本机地址使用支持 WebGPU 的 Chrome 或 Edge。');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('未找到 WebGPU 显卡。请检查浏览器的硬件加速设置和显卡驱动。');
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  if (!context) {
    device.destroy();
    throw new Error('无法创建 WebGPU 画布。');
  }

  let disposed = false;
  let textures;
  device.addEventListener('uncapturederror', event => {
    if (!disposed) onError(event.error);
  });
  device.lost.then(info => {
    if (!disposed) onError(new Error(info.message || 'WebGPU 设备连接已断开，请刷新页面。'));
  });

  try {
    context.configure({ device, format, alphaMode: 'opaque' });
    const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const uniformLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility, buffer: { minBindingSize: 256 } }] });
    const textureLayout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ] });
    const opaqueLayout = device.createPipelineLayout({ bindGroupLayouts: [uniformLayout] });
    const waterLayout = device.createPipelineLayout({ bindGroupLayouts: [uniformLayout, textureLayout] });
    const [terrainModule, skyModule, waterModule] = await Promise.all([
      shaderModule(device, 'Terrain WGSL', terrainShader),
      shaderModule(device, 'Sky WGSL', skyShader),
      shaderModule(device, 'Water WGSL', skyShader + waterShader),
    ]);
    const [terrainPipeline, skyPipeline, waterPipeline] = await Promise.all([
      device.createRenderPipelineAsync({
        label: 'Coastal terrain',
        layout: opaqueLayout,
        vertex: { module: terrainModule, entryPoint: 'terrainVertex', buffers: [{ arrayStride: 24, attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
        ] }] },
        fragment: { module: terrainModule, entryPoint: 'terrainFragment', targets: [{ format: hdrFormat }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
      }),
      device.createRenderPipelineAsync({
        label: 'Maritime sky',
        layout: opaqueLayout,
        vertex: { module: skyModule, entryPoint: 'skyVertex' },
        fragment: { module: skyModule, entryPoint: 'skyFragment', targets: [{ format: hdrFormat }] },
        depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: 'less-equal' },
      }),
      device.createRenderPipelineAsync({
        label: 'Ocean and underwater composition',
        layout: waterLayout,
        vertex: { module: waterModule, entryPoint: 'waterVertex' },
        fragment: { module: waterModule, entryPoint: 'waterFragment', targets: [{ format }] },
      }),
    ]);

    const uniform = () => {
      const buffer = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const bindGroup = device.createBindGroup({ layout: uniformLayout, entries: [{ binding: 0, resource: { buffer } }] });
      return { buffer, bindGroup, data: new Float32Array(64) };
    };
    const reflected = uniform();
    const directlyVisible = uniform();
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const terrain = buildTerrain();
    const vertices = upload(device, 'Coast and seabed vertices', terrain.vertices, GPUBufferUsage.VERTEX);
    const indices = upload(device, 'Coast and seabed indices', terrain.indices, GPUBufferUsage.INDEX);
    const indexCount = terrain.indices.length;

    function resize(quality) {
      const profile = qualityProfiles[quality];
      const cssWidth = Math.max(1, canvas.clientWidth);
      const cssHeight = Math.max(1, canvas.clientHeight);
      const maxSize = device.limits.maxTextureDimension2D;
      const scale = Math.min(profile.scale * Math.min(window.devicePixelRatio || 1, 1.65),
        Math.sqrt(profile.pixels / (cssWidth * cssHeight)), maxSize / Math.max(cssWidth, cssHeight));
      const width = Math.max(1, Math.floor(cssWidth * scale));
      const height = Math.max(1, Math.floor(cssHeight * scale));
      if (textures?.width === width && textures?.height === height && textures?.quality === quality) return;

      textures?.attachments.forEach(texture => texture.destroy());
      canvas.width = width;
      canvas.height = height;
      const mirrorWidth = Math.max(1, Math.floor(width * profile.reflection));
      const mirrorHeight = Math.max(1, Math.floor(height * profile.reflection));
      const make = (label, format, size, sampled = true) => device.createTexture({
        label, format, size, usage: GPUTextureUsage.RENDER_ATTACHMENT | (sampled ? GPUTextureUsage.TEXTURE_BINDING : 0),
      });
      const sceneColor = make('Opaque color', hdrFormat, [width, height]);
      const sceneDepth = make('Opaque depth', depthFormat, [width, height]);
      const mirrorColor = make('Planar reflection', hdrFormat, [mirrorWidth, mirrorHeight]);
      const mirrorDepth = make('Reflection depth', depthFormat, [mirrorWidth, mirrorHeight], false);
      const [mainColor, mainDepth, reflectionColor, reflectionDepth] = [sceneColor, sceneDepth, mirrorColor, mirrorDepth]
        .map(texture => texture.createView());
      textures = {
        width, height, quality, mirrorWidth, mirrorHeight, mainColor, mainDepth, reflectionColor, reflectionDepth,
        attachments: [sceneColor, sceneDepth, mirrorColor, mirrorDepth],
        composite: device.createBindGroup({ layout: textureLayout, entries: [
          { binding: 0, resource: mainColor }, { binding: 1, resource: mainDepth },
          { binding: 2, resource: reflectionColor }, { binding: 3, resource: sampler },
        ] }),
      };
    }

    function drawOpaque(encoder, colorView, depthView, bindGroup, reflection) {
      const pass = encoder.beginRenderPass({
        label: reflection ? 'Planar reflection' : 'Above and below sea geometry',
        colorAttachments: [{ view: colorView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
        depthStencilAttachment: { view: depthView, depthLoadOp: 'clear', depthStoreOp: reflection ? 'discard' : 'store', depthClearValue: 1 },
      });
      pass.setBindGroup(0, bindGroup);
      pass.setPipeline(terrainPipeline);
      pass.setVertexBuffer(0, vertices);
      pass.setIndexBuffer(indices, 'uint32');
      pass.drawIndexed(indexCount);
      pass.setPipeline(skyPipeline);
      pass.draw(3);
      pass.end();
    }

    return {
      render(camera, settings, time) {
        if (disposed) return;
        resize(settings.quality);
        const { width, height, mirrorWidth, mirrorHeight, reflectionColor, reflectionDepth, mainColor, mainDepth } = textures;
        const matrices = cameraMatrices(camera, width / height);
        const [x, y, z] = camera.eye;
        for (const [target, reflection] of [[directlyVisible, false], [reflected, true]]) {
          const { data, buffer } = target;
          const [w, h] = reflection ? [mirrorWidth, mirrorHeight] : [width, height];
          data.set(reflection ? matrices.reflectionProjection : matrices.viewProjection, 0);
          data.set(matrices.reflectionProjection, 16);
          data.set(reflection ? matrices.inverseReflectionProjection : matrices.inverseViewProjection, 32);
          data.set([x, reflection ? -y : y, z, time], 48);
          data.set([...sun, settings.wind], 52);
          data.set([w, h, 1 / w, 1 / h], 56);
          data.set([Number(reflection), Number(y < 0), settings.waves, settings.clouds], 60);
          device.queue.writeBuffer(buffer, 0, data);
        }

        const encoder = device.createCommandEncoder();
        // A submerged camera cannot see the air-side planar reflection.
        if (y > -1.1) drawOpaque(encoder, reflectionColor, reflectionDepth, reflected.bindGroup, true);
        drawOpaque(encoder, mainColor, mainDepth, directlyVisible.bindGroup, false);
        const pass = encoder.beginRenderPass({
          label: 'Ocean optics and color grade',
          colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
        });
        pass.setPipeline(waterPipeline);
        pass.setBindGroup(0, directlyVisible.bindGroup);
        pass.setBindGroup(1, textures.composite);
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
      },
      dispose() {
        disposed = true;
        textures?.attachments.forEach(texture => texture.destroy());
        context.unconfigure();
        device.destroy();
      },
    };
  } catch (error) {
    disposed = true;
    context.unconfigure();
    device.destroy();
    throw error;
  }
}
