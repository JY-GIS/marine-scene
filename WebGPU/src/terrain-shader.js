export const terrainShader = /* wgsl */ `
struct TerrainVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
};

@vertex
fn terrainVertex(
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>
) -> TerrainVertexOutput {
  var output: TerrainVertexOutput;
  output.position = scene.viewProjection * vec4<f32>(position, 1.0);
  output.world = position;
  output.normal = normal;
  return output;
}

fn terrainHash(p: vec2<f32>) -> f32 {
  var h = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1099, 0.0973));
  h += dot(h, h.yzx + 31.32);
  return fract((h.x + h.y) * h.z);
}

fn terrainNoise(p: vec2<f32>) -> f32 {
  let cell = floor(p);
  let local = fract(p);
  let t = local * local * (3.0 - 2.0 * local);
  return mix(
    mix(terrainHash(cell), terrainHash(cell + vec2<f32>(1.0, 0.0)), t.x),
    mix(terrainHash(cell + vec2<f32>(0.0, 1.0)), terrainHash(cell + vec2<f32>(1.0, 1.0)), t.x),
    t.y
  );
}

fn terrainCaustic(p: vec2<f32>, time: f32) -> f32 {
  let q = p * 0.55 + vec2<f32>(time * 0.64, -time * 0.32);
  let u = q + vec2<f32>(1.15 * sin(q.y * 0.79 - time * 0.7), 0.93 * cos(q.x * 0.83 + time * 0.8));
  let wave = sin(u.x * 1.26) + sin(u.y * 1.03) + 0.67 * sin(dot(u, vec2<f32>(1.43, -1.57)));
  let reflected = sin(dot(q, vec2<f32>(0.8, 1.18)) + sin(q.x * 0.48))
    + sin(dot(q, vec2<f32>(-1.51, 0.54)) - time * 0.88);
  return (1.0 - smoothstep(0.025, 0.29, abs(wave))) * (0.55 + 0.45 * abs(sin(q.y + q.x * 0.3)))
    + (1.0 - smoothstep(0.02, 0.21, abs(reflected))) * 0.32;
}

@fragment
fn terrainFragment(input: TerrainVertexOutput) -> @location(0) vec4<f32> {
  let p = input.world;
  if (scene.options.x > 0.5 && p.y < -0.15) {
    discard;
  }

  let normal = normalize(input.normal);
  let horizontal = p.xz;
  let observer = scene.eyeTime.xyz - p;
  let distanceToEye = length(observer);
  let rotated = vec2<f32>(dot(horizontal, vec2<f32>(0.84, -0.54)), dot(horizontal, vec2<f32>(0.54, 0.84)));
  let large = terrainNoise(rotated * 0.018 + vec2<f32>(8.4, 2.7));
  let patches = terrainNoise(horizontal * 0.065 + vec2<f32>(large * 2.4, -large * 1.7));
  let small = terrainNoise(rotated * 0.31 + patches * 1.17);
  let grain = mix(terrainNoise(horizontal * 1.19 + p.y * 0.19), 0.5, smoothstep(105.0, 410.0, distanceToEye));
  let gravel = mix(patches * 0.38 + small * 0.62, grain, 0.26);
  let flat = max(0.0, normal.y);
  let sunlight = scene.sunWind.xyz;
  let direct = max(dot(normal, sunlight), 0.0);
  let sand = mix(vec3<f32>(0.43, 0.31, 0.17), vec3<f32>(0.86, 0.71, 0.49), gravel);

  if (p.y < -0.25) {
    let depth = -p.y;
    let ledges = 1.0 - smoothstep(0.45, 0.94, flat);
    let shelfPatches = smoothstep(0.34, 0.70, large * 0.26 + patches * 0.57 + small * 0.29);
    let rock = mix(vec3<f32>(0.025, 0.063, 0.061), vec3<f32>(0.18, 0.23, 0.15), gravel);
    let substrate = mix(sand, rock, max(ledges, shelfPatches * smoothstep(1.5, 10.0, depth)));
    let caustic = terrainCaustic(horizontal + p.y * sunlight.xz, scene.eyeTime.w);
    let focusedLight = caustic * exp(-depth * 0.058) * (0.33 + 0.70 * direct);
    let bedLight = vec3<f32>(0.23, 0.34, 0.36) + vec3<f32>(0.39, 0.52, 0.53) * direct;
    let focusedColor = vec3<f32>(0.077, 0.27, 0.26) * focusedLight;
    return vec4<f32>(substrate * bedLight + focusedColor * (0.78 + substrate), 1.0);
  }

  let slope = 1.0 - flat;
  let bedding = rotated.y + p.y * 0.25;
  let warpedFace = vec2<f32>(rotated.x + p.y * 0.17 + patches * 3.2, p.y + 0.34 * rotated.y);
  let clefts = terrainNoise(warpedFace * vec2<f32>(0.23, 0.036) + large * 1.7);
  let flutes = terrainNoise(warpedFace * vec2<f32>(0.75, 0.08) + clefts * 1.55);
  let rockGrain = terrainNoise(vec2<f32>(warpedFace.x * 0.57, bedding * 0.44) + flutes * 0.89);
  let rockVariation = clamp(clefts * 0.49 + flutes * 0.34 + rockGrain * 0.17, 0.0, 1.0);
  let limestone = mix(vec3<f32>(0.18, 0.141, 0.092), vec3<f32>(0.86, 0.77, 0.58), smoothstep(0.12, 0.72, rockVariation));
  let shale = mix(vec3<f32>(0.026, 0.034, 0.026), vec3<f32>(0.16, 0.169, 0.101), smoothstep(0.23, 0.77, rockVariation));
  let paleCliff = max(1.0 - smoothstep(14.0, 102.0, abs(p.x + 240.0)), 0.81 * (1.0 - smoothstep(16.0, 65.0, abs(p.x - 296.0))));
  let calcareous = smoothstep(0.44, 0.68, large * 0.37 + patches * 0.21 + flutes * 0.12
    + paleCliff * (1.0 - smoothstep(15.0, 63.0, p.y)) * 0.36);
  let seaStack = 1.0 - smoothstep(21.0, 59.0, length((horizontal - vec2<f32>(91.0, 81.0)) * vec2<f32>(1.0, 1.27)));
  let rock = mix(shale, limestone, max(calcareous, seaStack * 0.91));
  let gullyShade = smoothstep(0.28, 0.67, clefts * 0.65 + flutes * 0.35);
  let rockShade = mix(1.0, 0.27 + 0.73 * gullyShade, smoothstep(0.1, 0.55, slope));

  let vegetation = clamp(large * 0.46 + patches * 0.47 + small * 0.29 - 0.08, 0.0, 1.0);
  let grass = mix(vec3<f32>(0.091, 0.123, 0.031), vec3<f32>(0.44, 0.368, 0.133), smoothstep(0.19, 0.74, vegetation));
  let scrub = mix(vec3<f32>(0.024, 0.049, 0.013), vec3<f32>(0.092, 0.139, 0.040), small);
  let scrubCover = smoothstep(0.42, 0.68, patches * 0.49 + small * 0.33 + large * 0.22)
    * smoothstep(0.20, 0.74, large + slope * 0.3);
  let grassland = mix(grass, scrub, scrubCover * 0.92) * (0.67 + 0.48 * gravel);
  let beachWidth = 1.0 - smoothstep(36.0, 111.0, abs(p.x + 22.0 + 10.0 * (patches - 0.5)));
  let beach = beachWidth * (1.0 - smoothstep(4.4 + small, 8.4 + patches * 2.0, p.y)) * smoothstep(0.72, 0.94, flat);
  let bare = max(
    smoothstep(0.23, 0.56, slope + (clefts - 0.5) * 0.26),
    (1.0 - smoothstep(2.5, 18.0 + patches * 16.0, p.y)) * (1.0 - beachWidth * 0.84)
  );
  let pebbles = smoothstep(0.71, 0.92, grain * 0.66 + small * 0.34);
  let beachSand = mix(sand, rock * 0.7, pebbles * 0.74);
  let base = mix(mix(grassland, rock * rockShade, max(bare, seaStack * 0.98)), beachSand, beach);
  let wet = (1.0 - smoothstep(-0.23, 0.9 + patches, p.y)) * 0.45;
  let view = normalize(observer);
  let glint = pow(max(dot(reflect(-sunlight, normal), view), 0.0), 34.0) * wet;
  let cloudLight = mix(0.51, 1.0, smoothstep(0.18, 0.74, terrainNoise(rotated * 0.006 + vec2<f32>(14.9, 7.7))));
  let hemisphere = vec3<f32>(0.12, 0.16, 0.22) * (0.48 + 0.52 * flat);
  let irradiance = hemisphere + vec3<f32>(1.12, 1.05, 0.88) * direct * cloudLight;
  let lit = base * irradiance * (1.0 - wet) + vec3<f32>(0.29, 0.37, 0.38) * glint;
  let haze = 1.0 - exp(-distanceToEye * 0.00014);
  return vec4<f32>(mix(lit, vec3<f32>(0.16, 0.27, 0.39), haze * 0.72), 1.0);
}
`;
