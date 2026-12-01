export const terrainVertex = /* glsl */ `
in vec3 a_position;
in vec3 a_normal;
uniform mat4 u_viewProjection;
out vec3 v_world;
out vec3 v_normal;

void main() {
  v_world = a_position;
  v_normal = a_normal;
  gl_Position = u_viewProjection * vec4(a_position, 1.0);
}
`;

export const terrainFragment = /* glsl */ `
in vec3 v_world;
in vec3 v_normal;
uniform vec3 u_eye;
uniform float u_time;
uniform vec4 u_sunWind;
uniform float u_clip;

float terrainHash(vec2 p) {
  vec3 h = fract(p.xyx * vec3(0.1031, 0.1099, 0.0973));
  h += dot(h, h.yzx + 31.32);
  return fract((h.x + h.y) * h.z);
}

float terrainNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 local = fract(p);
  vec2 t = local * local * (3.0 - 2.0 * local);
  return mix(
    mix(terrainHash(cell), terrainHash(cell + vec2(1.0, 0.0)), t.x),
    mix(terrainHash(cell + vec2(0.0, 1.0)), terrainHash(cell + vec2(1.0, 1.0)), t.x),
    t.y
  );
}

float terrainCaustic(vec2 p, float time) {
  vec2 q = p * 0.55 + vec2(time * 0.64, -time * 0.32);
  vec2 u = q + vec2(1.15 * sin(q.y * 0.79 - time * 0.7), 0.93 * cos(q.x * 0.83 + time * 0.8));
  float wave = sin(u.x * 1.26) + sin(u.y * 1.03) + 0.67 * sin(dot(u, vec2(1.43, -1.57)));
  float reflected = sin(dot(q, vec2(0.8, 1.18)) + sin(q.x * 0.48))
    + sin(dot(q, vec2(-1.51, 0.54)) - time * 0.88);
  return (1.0 - smoothstep(0.025, 0.29, abs(wave))) * (0.55 + 0.45 * abs(sin(q.y + q.x * 0.3)))
    + (1.0 - smoothstep(0.02, 0.21, abs(reflected))) * 0.32;
}

vec3 terrainRadiance(vec3 p, vec3 normal, vec3 observer) {
  vec2 horizontal = p.xz;
  float distanceToEye = length(observer);
  vec2 rotated = vec2(dot(horizontal, vec2(0.84, -0.54)), dot(horizontal, vec2(0.54, 0.84)));
  float broadVariation = terrainNoise(rotated * 0.018 + vec2(8.4, 2.7));
  float patches = terrainNoise(horizontal * 0.065 + vec2(broadVariation * 2.4, -broadVariation * 1.7));
  float smallVariation = terrainNoise(rotated * 0.31 + patches * 1.17);
  float grain = mix(terrainNoise(horizontal * 1.19 + p.y * 0.19), 0.5, smoothstep(105.0, 410.0, distanceToEye));
  float gravel = mix(patches * 0.38 + smallVariation * 0.62, grain, 0.26);
  float flatness = max(0.0, normal.y);
  vec3 sunlight = u_sunWind.xyz;
  float direct = max(dot(normal, sunlight), 0.0);
  vec3 sand = mix(vec3(0.43, 0.31, 0.17), vec3(0.86, 0.71, 0.49), gravel);

  if (p.y < -0.25) {
    float depth = -p.y;
    float ledges = 1.0 - smoothstep(0.45, 0.94, flatness);
    float shelfPatches = smoothstep(0.34, 0.70, broadVariation * 0.26 + patches * 0.57 + smallVariation * 0.29);
    vec3 rock = mix(vec3(0.025, 0.063, 0.061), vec3(0.18, 0.23, 0.15), gravel);
    vec3 substrate = mix(sand, rock, max(ledges, shelfPatches * smoothstep(1.5, 10.0, depth)));
    float caustic = terrainCaustic(horizontal + p.y * sunlight.xz, u_time);
    float focusedLight = caustic * exp(-depth * 0.058) * (0.33 + 0.70 * direct);
    vec3 bedLight = vec3(0.23, 0.34, 0.36) + vec3(0.39, 0.52, 0.53) * direct;
    vec3 focusedColor = vec3(0.077, 0.27, 0.26) * focusedLight;
    return substrate * bedLight + focusedColor * (0.78 + substrate);
  }

  float slope = 1.0 - flatness;
  float bedding = rotated.y + p.y * 0.25;
  vec2 warpedFace = vec2(rotated.x + p.y * 0.17 + patches * 3.2, p.y + 0.34 * rotated.y);
  float clefts = terrainNoise(warpedFace * vec2(0.23, 0.036) + broadVariation * 1.7);
  float flutes = terrainNoise(warpedFace * vec2(0.75, 0.08) + clefts * 1.55);
  float rockGrain = terrainNoise(vec2(warpedFace.x * 0.57, bedding * 0.44) + flutes * 0.89);
  float rockVariation = clamp(clefts * 0.49 + flutes * 0.34 + rockGrain * 0.17, 0.0, 1.0);
  vec3 limestone = mix(vec3(0.18, 0.141, 0.092), vec3(0.86, 0.77, 0.58), smoothstep(0.12, 0.72, rockVariation));
  vec3 shale = mix(vec3(0.026, 0.034, 0.026), vec3(0.16, 0.169, 0.101), smoothstep(0.23, 0.77, rockVariation));
  float paleCliff = max(1.0 - smoothstep(14.0, 102.0, abs(p.x + 240.0)), 0.81 * (1.0 - smoothstep(16.0, 65.0, abs(p.x - 296.0))));
  float calcareous = smoothstep(0.44, 0.68, broadVariation * 0.37 + patches * 0.21 + flutes * 0.12
    + paleCliff * (1.0 - smoothstep(15.0, 63.0, p.y)) * 0.36);
  float seaStack = 1.0 - smoothstep(21.0, 59.0, length((horizontal - vec2(91.0, 81.0)) * vec2(1.0, 1.27)));
  vec3 rock = mix(shale, limestone, max(calcareous, seaStack * 0.91));
  float gullyShade = smoothstep(0.28, 0.67, clefts * 0.65 + flutes * 0.35);
  float rockShade = mix(1.0, 0.27 + 0.73 * gullyShade, smoothstep(0.1, 0.55, slope));

  float vegetation = clamp(broadVariation * 0.46 + patches * 0.47 + smallVariation * 0.29 - 0.08, 0.0, 1.0);
  vec3 grass = mix(vec3(0.091, 0.123, 0.031), vec3(0.44, 0.368, 0.133), smoothstep(0.19, 0.74, vegetation));
  vec3 scrub = mix(vec3(0.024, 0.049, 0.013), vec3(0.092, 0.139, 0.040), smallVariation);
  float scrubCover = smoothstep(0.42, 0.68, patches * 0.49 + smallVariation * 0.33 + broadVariation * 0.22)
    * smoothstep(0.20, 0.74, broadVariation + slope * 0.3);
  vec3 grassland = mix(grass, scrub, scrubCover * 0.92) * (0.67 + 0.48 * gravel);
  float beachWidth = 1.0 - smoothstep(36.0, 111.0, abs(p.x + 22.0 + 10.0 * (patches - 0.5)));
  float beach = beachWidth * (1.0 - smoothstep(4.4 + smallVariation, 8.4 + patches * 2.0, p.y)) * smoothstep(0.72, 0.94, flatness);
  float bare = max(
    smoothstep(0.23, 0.56, slope + (clefts - 0.5) * 0.26),
    (1.0 - smoothstep(2.5, 18.0 + patches * 16.0, p.y)) * (1.0 - beachWidth * 0.84)
  );
  float pebbles = smoothstep(0.71, 0.92, grain * 0.66 + smallVariation * 0.34);
  vec3 beachSand = mix(sand, rock * 0.7, pebbles * 0.74);
  vec3 base = mix(mix(grassland, rock * rockShade, max(bare, seaStack * 0.98)), beachSand, beach);
  float wet = (1.0 - smoothstep(-0.23, 0.9 + patches, p.y)) * 0.45;
  vec3 view = normalize(observer);
  float glint = pow(max(dot(reflect(-sunlight, normal), view), 0.0), 34.0) * wet;
  float cloudLight = mix(0.51, 1.0, smoothstep(0.18, 0.74, terrainNoise(rotated * 0.006 + vec2(14.9, 7.7))));
  vec3 hemisphere = vec3(0.12, 0.16, 0.22) * (0.48 + 0.52 * flatness);
  vec3 irradiance = hemisphere + vec3(1.12, 1.05, 0.88) * direct * cloudLight;
  vec3 lit = base * irradiance * (1.0 - wet) + vec3(0.29, 0.37, 0.38) * glint;
  float haze = 1.0 - exp(-distanceToEye * 0.00014);
  return mix(lit, vec3(0.16, 0.27, 0.39), haze * 0.72);
}

void main() {
  if (u_clip > 0.5 && v_world.y < -0.15) {
    discard;
  }

  vec3 radiance = terrainRadiance(v_world, normalize(v_normal), u_eye - v_world);
  out_FragColor = vec4(sqrt(clamp(radiance * 0.5, 0.0, 1.0)), 1.0);
}
`;
