const swells = [
  [0.78, 0.63, 0.165, 0.38],
  [-0.37, 0.93, 0.280, 0.21],
  [0.94, -0.34, 0.435, 0.14],
  [0.25, 0.97, 0.704, 0.075],
  [-0.90, 0.44, 1.019, 0.040],
];

export function sampleWaterHeight(x, z, time, wind, waves) {
  return swells.reduce((height, [east, north, frequency, amplitude], index) => {
    const phase = (x * east + z * north) * frequency - time * Math.sqrt(frequency * 9.81) + index * 1.81;
    return height + amplitude * Math.sin(phase);
  }, 0) * waves * (0.65 + 0.70 * wind);
}

export const waterShader = /* wgsl */ `
@group(1) @binding(0) var opaqueColor: texture_2d<f32>;
@group(1) @binding(1) var opaqueDepth: texture_depth_2d;
@group(1) @binding(2) var reflectedColor: texture_2d<f32>;
@group(1) @binding(3) var sceneSampler: sampler;

const UP = vec3<f32>(0.0, 1.0, 0.0);
const SWELLS = array<vec4<f32>, 5>(
  ${swells.map(wave => `vec4<f32>(${wave.map(value => value.toFixed(3)).join(', ')})`).join(',\n  ')},
);
const RIPPLES = array<vec4<f32>, 10>(
  vec4<f32>( 0.808,  0.589,  1.16, 0.15),
  vec4<f32>( 0.313,  0.950,  1.65, 0.12),
  vec4<f32>( 0.765,  0.644,  2.1, 0.11),
  vec4<f32>( 0.494,  0.870,  3.4, 0.13),
  vec4<f32>( 0.943,  0.333,  4.7, 0.10),
  vec4<f32>(-0.287,  0.958,  6.3, 0.085),
  vec4<f32>( 0.603,  0.798,  8.8, 0.078),
  vec4<f32>(-0.726,  0.688, 11.4, 0.064),
  vec4<f32>( 0.974, -0.226, 15.6, 0.051),
  vec4<f32>( 0.121,  0.993, 23.0, 0.044),
);

fn swellScale() -> f32 {
  return scene.options.z * mix(0.65, 1.35, scene.sunWind.w);
}

fn wavePhase(p: vec2<f32>, wave: vec4<f32>, i: u32) -> f32 {
  return dot(p, wave.xy) * wave.z - scene.eyeTime.w * sqrt(wave.z * 9.81) + f32(i) * 1.81;
}

fn waterHeight(p: vec2<f32>) -> f32 {
  var height = 0.0;
  for (var i = 0u; i < 5u; i++) {
    let wave = SWELLS[i];
    height += wave.w * sin(wavePhase(p, wave, i));
  }
  return height * swellScale();
}

fn waterSurface(eye: vec3<f32>, ray: vec3<f32>, maximum: f32, submerged: bool) -> f32 {
  let amplitude = 0.86 * swellScale() + 0.025;
  let side = select(1.0, -1.0, submerged);
  if (abs(eye.y) <= amplitude * 1.4 && abs(ray.y) < 0.15) {
    var last = 0.0;
    var distance = 0.16;
    for (var i = 0u; i < 19u; i++) {
      if (distance > maximum) { break; }
      let p = eye + ray * distance;
      if ((p.y - waterHeight(p.xz)) * side <= 0.0) {
        var low = last;
        var high = distance;
        for (var j = 0u; j < 5u; j++) {
          let middle = (low + high) * 0.5;
          let q = eye + ray * middle;
          if ((q.y - waterHeight(q.xz)) * side > 0.0) { low = middle; }
          else { high = middle; }
        }
        return (low + high) * 0.5;
      }
      last = distance;
      distance += mix(0.30, 7.0, smoothstep(0.0, 45.0, distance));
    }
  }
  if (ray.y * side >= -0.000015) { return -1.0; }

  let plane = -eye.y / ray.y;
  let minimum = max(0.0, plane - amplitude / abs(ray.y));
  if (minimum >= maximum) { return -1.0; }
  // At distance, the resolved swells fade into the mean sea plane.
  if (plane > 380.0) { return select(-1.0, plane, plane < maximum); }
  var estimate = clamp(plane, minimum, maximum);
  for (var i = 0u; i < 4u; i++) {
    let p = eye + ray * estimate;
    let fade = 1.0 - smoothstep(70.0, 375.0, estimate);
    estimate = mix(estimate, clamp(plane + waterHeight(p.xz) * fade / ray.y, minimum, maximum), 0.63);
  }
  let p = eye + ray * estimate;
  let residual = abs(p.y - waterHeight(p.xz) * (1.0 - smoothstep(70.0, 375.0, estimate)));
  return select(-1.0, estimate, estimate > 0.003 && estimate < maximum - 0.015 && residual < 0.42);
}

fn waterNormal(p: vec2<f32>, pixelSpan: f32) -> vec3<f32> {
  var slope = vec2<f32>(0.0);
  for (var i = 0u; i < 5u; i++) {
    let wave = SWELLS[i];
    slope += wave.xy * wave.z * wave.w * cos(wavePhase(p, wave, i));
  }
  slope *= swellScale();
  let wind = mix(0.26, 1.48, scene.sunWind.w) * mix(0.30, 1.0, scene.options.z);
  let t = scene.eyeTime.w;
  let group = 0.63 + 0.37 * sin(dot(p, vec2<f32>(0.13, -0.097)) + t * 0.85)
    * sin(dot(p, vec2<f32>(0.05, 0.21)) - t * 0.59);
  for (var i = 0u; i < 10u; i++) {
    let wave = RIPPLES[i];
    let phase = wavePhase(p, wave, i) + 0.59 * sin(dot(p, wave.yx) * 0.24 + 0.39 * t);
    let bandWeight = 1.0 - smoothstep(0.65, 2.9, wave.z * pixelSpan);
    slope += wave.xy * wave.w * (cos(phase) + 0.18 * cos(phase * 2.0)) * bandWeight * wind * group;
  }
  return normalize(vec3<f32>(-slope.x, 1.0, -slope.y));
}

fn unproject(uv: vec2<f32>, depth: f32) -> vec3<f32> {
  let clip = vec4<f32>(uv * vec2<f32>(2.0, -2.0) + vec2<f32>(-1.0, 1.0), depth, 1.0);
  let world = scene.inverseViewProjection * clip;
  return world.xyz / world.w;
}

fn project(point: vec3<f32>, matrix: mat4x4<f32>) -> vec2<f32> {
  let clip = matrix * vec4<f32>(point, 1.0);
  return clip.xy / max(clip.w, 0.001) * vec2<f32>(0.5, -0.5) + 0.5;
}

fn validUV(uv: vec2<f32>) -> bool {
  return all(uv > vec2<f32>(0.0)) && all(uv < vec2<f32>(1.0));
}

fn depthAt(uv: vec2<f32>) -> f32 {
  let pixel = vec2<i32>(clamp(uv * scene.viewport.xy, vec2<f32>(0.0), scene.viewport.xy - 1.0));
  return textureLoad(opaqueDepth, pixel, 0);
}

fn lightInWater(color: vec3<f32>, metres: f32, vertical: f32) -> vec3<f32> {
  let transmittance = exp(-vec3<f32>(0.195, 0.082, 0.041) * metres);
  let ambient = mix(vec3<f32>(0.0018, 0.012, 0.041), vec3<f32>(0.004, 0.062, 0.107), vertical);
  return color * transmittance + ambient * (1.0 - transmittance);
}

fn motes(eye: vec3<f32>, ray: vec3<f32>, maximum: f32) -> vec3<f32> {
  var spark = 0.0;
  let t = scene.eyeTime.w;
  for (var i = 0u; i < 5u; i++) {
    let sampleDistance = 3.4 + f32(i * i) * 2.4;
    if (sampleDistance > maximum) { break; }
    let p = eye + ray * sampleDistance;
    let grid = vec3<f32>(p.x, p.y - t * 0.24, p.z) * 0.85;
    let cell = floor(grid);
    let hash = fract(sin(dot(cell, vec3<f32>(33.38, 97.07, 47.11))) * 4271.93);
    let location = fract(hash * vec3<f32>(67.19, 91.71, 73.38)) * 0.56 + 0.22;
    let offset = (location - fract(grid)) / 0.85;
    let distance = length(offset - ray * dot(offset, ray));
    let radius = mix(0.0055, 0.023, hash * hash);
    let blur = max(0.001, sampleDistance * scene.viewport.w * 0.43);
    let point = 1.0 - smoothstep(radius * 0.55, radius + blur, distance);
    let ring = point * smoothstep(radius * 0.31, radius * 0.69, distance);
    spark += mix(point, ring, smoothstep(0.88, 0.96, hash))
      * exp(-sampleDistance * 0.048) * smoothstep(0.55, 0.93, hash);
  }
  return spark * vec3<f32>(0.069, 0.32, 0.38);
}

fn grade(color: vec3<f32>) -> vec3<f32> {
  let exposed = max(color, vec3<f32>(0.0)) * vec3<f32>(1.07, 1.055, 1.09);
  let mapped = exposed * (1.0 + exposed * 0.19) / (1.0 + exposed * (0.37 + exposed * 0.21));
  let srgb = select(12.92 * mapped, 1.055 * pow(mapped, vec3<f32>(1.0 / 2.4)) - 0.055,
    mapped > vec3<f32>(0.0031308));
  return clamp(srgb, vec3<f32>(0.0), vec3<f32>(1.0));
}

@vertex fn waterVertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  let points = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(points[index], 0.0, 1.0);
}

@fragment fn waterFragment(@builtin(position) pixel: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = pixel.xy * scene.viewport.zw;
  let camera = scene.eyeTime.xyz;
  let ray = normalize(unproject(uv, 1.0) - camera);
  let span = max(length(dpdx(ray)), length(dpdy(ray)));
  let rawDepth = depthAt(uv);
  let hasGround = rawDepth < 0.999998;
  let ground = unproject(uv, rawDepth);
  let cameraDistance = select(3500.0, length(ground - camera), hasGround);
  // Near the waterline, rays enter the rendered image on the camera's near side of each wave.
  let crossing = 1.0 - smoothstep(0.12, 0.90, abs(camera.y - waterHeight(camera.xz)));
  let lensDistance = min(1.08 * crossing, cameraDistance * 0.22);
  let eye = camera + ray * lensDistance;
  let groundDistance = cameraDistance - lensDistance;
  let base = textureSampleLevel(opaqueColor, sceneSampler, uv, 0.0).rgb;
  let submerged = eye.y < waterHeight(eye.xz);
  let intersection = waterSurface(eye, ray, groundDistance, submerged);
  let scatter = 0.18 + 0.55 * smoothstep(-0.30, 0.90, ray.y);
  var color = base;

  if (intersection >= 0.0) {
    let p = eye + ray * intersection;
    let pixelSpan = span * intersection * min(3.5, 0.55 / max(0.10, abs(ray.y)));
    let n = waterNormal(p.xz, pixelSpan);
    let viewCos = clamp(dot(n, -ray), 0.0, 1.0);
    let refractedRay = refract(ray, n, 1.0 / 1.333);
    let fresnel = 0.023 + 0.977 * pow(1.0 - viewCos, 5.0);

    if (submerged) {
      let escape = refract(ray, -n, 1.333);
      let insideCos = clamp(dot(ray, n), 0.0, 1.0);
      let reflectedRay = reflect(ray, -n);
      let seaGlow = vec3<f32>(0.0016, 0.038, 0.075);
      var windowColor = seaGlow * (0.60 + 0.40 * abs(reflectedRay.y));
      if (dot(escape, escape) > 0.5) {
        let exitUV = project(p + escape * 250.0, scene.viewProjection);
        var dryView = clearSkyColor(escape);
        if (validUV(exitUV)) {
          let dryDepth = depthAt(exitUV);
          if (dryDepth >= 0.999998 || unproject(exitUV, dryDepth).y > 0.02) {
            dryView = textureSampleLevel(opaqueColor, sceneSampler, exitUV, 0.0).rgb;
          }
        }
        let boundary = 0.023 + 0.977 * pow(1.0 - insideCos, 5.0);
        windowColor = mix(dryView * vec3<f32>(0.48, 0.94, 1.0), windowColor, boundary);
      }
      color = lightInWater(windowColor, intersection, scatter) + motes(eye, ray, intersection);
    } else {
      let farRay = reflect(ray, n);
      let reflectedPoint = vec3<f32>(p.x, 0.0, p.z) + farRay * mix(25.0, 130.0, smoothstep(15.0, 260.0, intersection));
      let flatRay = reflect(ray, UP);
      let flatPoint = vec3<f32>(p.x, 0.0, p.z) + flatRay * mix(25.0, 130.0, smoothstep(15.0, 260.0, intersection));
      let offset = (project(reflectedPoint, scene.reflectionProjection) - project(flatPoint, scene.reflectionProjection)) * 0.55;
      let reflectionUV = project(vec3<f32>(p.x, 0.0, p.z), scene.reflectionProjection) + clamp(offset, vec2<f32>(-0.25), vec2<f32>(0.25));
      let border = min(reflectionUV, 1.0 - reflectionUV);
      let edge = smoothstep(0.0, 0.065, min(border.x, border.y));
      let reflected = mix(clearSkyColor(farRay), textureSampleLevel(reflectedColor, sceneSampler, reflectionUV, 0.0).rgb, edge);

      var bottom = vec3<f32>(0.002, 0.014, 0.029);
      var path = 155.0;
      var depth = 50.0;
      if (hasGround && ground.y < 0.75) {
        depth = max(0.0, p.y - ground.y);
        path = depth / max(0.20, -refractedRay.y);
        let hit = p + refractedRay * path;
        let distortedUV = project(mix(ground, hit, 0.52), scene.viewProjection);
        bottom = base;
        if (validUV(distortedUV)) {
          let distortedDepth = depthAt(distortedUV);
          if (distortedDepth < 0.999998 && unproject(distortedUV, distortedDepth).y < 0.35) {
            bottom = textureSampleLevel(opaqueColor, sceneSampler, distortedUV, 0.0).rgb;
          }
        }
      }

      let clarity = exp(-depth * 0.141);
      let glow = mix(vec3<f32>(0.0026, 0.024, 0.064), vec3<f32>(0.007, 0.209, 0.177), clarity);
      let transmittance = exp(-vec3<f32>(0.188, 0.081, 0.048) * path);
      let waterBody = bottom * transmittance * vec3<f32>(0.70, 0.92, 0.93) + glow * (1.0 - transmittance);
      let h = normalize(scene.sunWind.xyz - ray);
      let sheen = max(dot(n, h), 0.0);
      let windLobe = mix(138.0, 49.0, scene.sunWind.w);
      let glint = pow(sheen, windLobe) * 2.1 + 0.078 * pow(sheen, 12.0);
      let waveLight = clamp(0.88 + dot(n.xz, vec2<f32>(-0.71, 0.45)) * 1.45, 0.59, 1.30);
      color = mix(waterBody * waveLight, reflected, min(0.98, fresnel + 0.052));
      color += glint * vec3<f32>(1.0, 0.89, 0.70);

      let t = scene.eyeTime.w;
      let lace = sin(p.x * 0.91 + p.z * 0.52 + sin(p.z * 1.39 - t * 1.5))
        * sin(p.z * 1.15 - p.x * 0.39 + sin(p.x * 1.82 + t * 0.8));
      let wash = 0.45 + 0.37 * sin(depth * 4.4 - t * 2.5 + p.x * 0.27 + sin(p.z * 0.51));
      let foam = (1.0 - smoothstep(0.18, 1.65, depth)) * smoothstep(0.18, 0.80, lace + wash * 0.52)
        * (1.0 - smoothstep(80.0, 340.0, intersection));
      color = mix(color, vec3<f32>(0.64, 0.79, 0.78), foam * mix(0.22, 0.67, scene.sunWind.w));
      let haze = 0.81 * smoothstep(440.0, 3200.0, intersection);
      color = mix(color, clearSkyColor(vec3<f32>(ray.x, 0.018, ray.z)) * 0.72, haze);
    }
  } else if (submerged) {
    color = lightInWater(select(vec3<f32>(0.0), base, hasGround), groundDistance, scatter);
    color += motes(eye, ray, groundDistance);
  }
  return vec4<f32>(grade(color), 1.0);
}
`;
