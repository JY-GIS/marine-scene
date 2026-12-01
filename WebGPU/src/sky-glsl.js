export const clearSkyGLSL = /* glsl */ `
vec3 clearSkyColor(vec3 direction) {
  float height = max(direction.y, 0.0);
  float sunCosine = clamp(dot(direction, u_sunWind.xyz), 0.0, 1.0);
  vec3 zenith = vec3(0.010, 0.095, 0.340);
  vec3 horizon = vec3(0.159, 0.425, 0.730);
  float haze = exp(-height * 5.8);
  vec3 air = mix(zenith, horizon, haze);
  vec3 glow = vec3(1.0, 0.73, 0.46) * exp((sunCosine - 1.0) * 14.0) * 0.18;
  vec3 disk = vec3(15.0, 12.6, 9.6) * exp((sunCosine - 1.0) * 71000.0);
  float lowerHemisphere = exp(direction.y * 9.0);
  vec3 belowHorizon = mix(vec3(0.023, 0.058, 0.095), horizon, lowerHemisphere);
  return (direction.y < 0.0 ? belowHorizon : air) + glow + disk;
}
`;

export const skyVertex = /* glsl */ `
in vec2 a_position;
out vec2 v_clip;

void main() {
  v_clip = a_position;
  gl_Position = vec4(a_position, 1.0, 1.0);
}
`;

export const skyFragment = /* glsl */ `
in vec2 v_clip;
uniform mat4 u_inverseViewProjection;
uniform vec3 u_eye;
uniform float u_time;
uniform vec4 u_sunWind;
uniform float u_clouds;

${clearSkyGLSL}

const float CLOUD_BASE = 690.0;
const float CLOUD_HEIGHT = 370.0;
const mat3 CLOUD_NOISE_FRAME = mat3(
  vec3(0.00, 0.80, 0.60),
  vec3(-0.80, 0.36, -0.48),
  vec3(-0.60, -0.48, 0.64)
);

vec4 skyHash4(uvec4 value) {
  value = (value ^ (value >> 16u)) * 0x7feb352du;
  value = (value ^ (value >> 15u)) * 0x846ca68bu;
  value = value ^ (value >> 16u);
  return vec4(value & 0x00ffffffu) * (1.0 / 16777215.0);
}

float skyNoise2(vec2 point) {
  uvec2 corner = uvec2(ivec2(floor(point)));
  vec2 local = fract(point);
  vec2 blend = local * local * (3.0 - 2.0 * local);
  uint cell = corner.x * 0x9e3779b9u + corner.y * 0x85ebca6bu;
  vec4 values = skyHash4(cell + uvec4(0u, 0x9e3779b9u, 0x85ebca6bu, 0x24234424u));
  return mix(mix(values.x, values.y, blend.x), mix(values.z, values.w, blend.x), blend.y);
}

float skyNoise3(vec3 point) {
  uvec3 corner = uvec3(ivec3(floor(point)));
  vec3 local = fract(point);
  vec3 blend = local * local * (3.0 - 2.0 * local);
  uint cell = corner.x * 0x9e3779b9u + corner.y * 0x85ebca6bu + corner.z * 0xc2b2ae35u;
  uvec4 offset = uvec4(0u, 0x9e3779b9u, 0x85ebca6bu, 0x24234424u);
  vec4 nearPlane = skyHash4(cell + offset);
  vec4 farPlane = skyHash4(cell + offset + 0xc2b2ae35u);
  vec4 values = mix(nearPlane, farPlane, blend.z);
  return mix(mix(values.x, values.y, blend.x), mix(values.z, values.w, blend.x), blend.y);
}

float cloudDensity(vec3 point, float amount, float detail) {
  float height = (point.y - CLOUD_BASE) / CLOUD_HEIGHT;
  if (height <= 0.0 || height >= 1.0) {
    return 0.0;
  }

  vec2 weatherUV = point.xz * 0.00118 + vec2(7.7, -1.4);
  float weather = skyNoise2(weatherUV) * 0.76
    + skyNoise2(weatherUV * 2.07 + vec2(15.4, 21.3)) * 0.24;
  float coverage = smoothstep(0.735 - amount * 0.43, 0.91 - amount * 0.38, weather);
  if (coverage < 0.07) {
    return 0.0;
  }

  float profile = smoothstep(0.0, 0.21, height) * (1.0 - smoothstep(0.46, 1.0, height));
  vec3 uvw = point * vec3(0.00405, 0.00535, 0.00405) + vec3(8.9, -0.94, 0.4);
  vec3 rotated = CLOUD_NOISE_FRAME * uvw;
  float body = skyNoise3(uvw) * 0.67 + skyNoise3(rotated * 2.10 + vec3(5.1, 9.7, -3.5)) * 0.23;
  float shape = body + 0.10 * skyNoise3(rotated * 4.23 + vec3(-3.9, 8.2, 5.5));
  float threshold = 0.468 + (1.0 - coverage) * 0.233 + (1.0 - profile) * 0.31;
  if (shape < threshold - 0.035) {
    return 0.0;
  }

  float billows = detail * 0.062 * (skyNoise3(rotated * 8.61 + vec3(-5.0, 2.4, 8.3)) - 0.5);
  return smoothstep(threshold, threshold + 0.202, shape + billows);
}

vec3 skyColor(vec3 direction) {
  vec3 background = clearSkyColor(direction);
  float amount = clamp(u_clouds, 0.0, 1.0);
  if (amount < 0.01 || abs(direction.y) < 0.016) {
    return background;
  }

  float drift = u_time * (1.0 + u_sunWind.w * 1.4);
  vec3 origin = u_eye + vec3(drift, 0.0, drift * 0.38);
  float lowHit = (CLOUD_BASE - origin.y) / direction.y;
  float highHit = (CLOUD_BASE + CLOUD_HEIGHT - origin.y) / direction.y;
  float entry = max(0.0, min(lowHit, highHit));
  float exitDistance = min(entry + 1950.0, max(lowHit, highHit));
  if (exitDistance <= entry) {
    return background;
  }

  // The high layer is stretched along the wind and remains thin near the horizon.
  float highRay = (1970.0 - origin.y) / direction.y;
  if (highRay > 0.0 && highRay < 21000.0) {
    vec2 highUV = (origin.xz + highRay * direction.xz) * vec2(0.00046, 0.00120);
    float streaks = skyNoise2(highUV) * 0.71 + 0.29 * skyNoise2(highUV * 2.13 + 5.1);
    float cirrus = smoothstep(0.62, 0.89, streaks) * (1.0 - smoothstep(11200.0, 21000.0, highRay));
    background = mix(background, vec3(0.55, 0.71, 0.85), cirrus * amount * 0.28);
  }

  float layerFade = 1.0 - smoothstep(3400.0, 7300.0, entry);
  if (layerFade < 0.001) {
    return background;
  }

  float path = exitDistance - entry;
  float stepSize = clamp(path / 10.0, 27.0, 36.0);
  int steps = int(ceil(path / stepSize));
  float detail = 1.0 - smoothstep(2000.0, 5900.0, entry);
  float distanceHaze = 1.0 - exp(-entry * 0.000068);
  vec3 cloudHaze = vec3(0.207, 0.432, 0.700);
  float phase = pow(max(dot(direction, u_sunWind.xyz), 0.0), 5.0);
  float offset = mix(0.22, 0.78, skyNoise2(direction.xy * 1130.0));
  float transmittance = 1.0;
  vec3 clouds = vec3(0.0);

  for (int index = 0; index < steps; ++index) {
    float start = float(index) * stepSize;
    float segment = min(path - start, stepSize);
    vec3 position = origin + direction * (entry + start + offset * segment);
    float density = cloudDensity(position, amount, detail);
    if (density < 0.007) {
      continue;
    }

    // A forward density probe approximates the local shadow cast by the next billow.
    float sunward = cloudDensity(position + u_sunWind.xyz * 76.0, amount, 0.0);
    float height = clamp((position.y - CLOUD_BASE) / CLOUD_HEIGHT, 0.0, 1.0);
    float direct = exp(-2.47 * (density * 0.43 + sunward * 1.31));
    vec3 ambient = mix(vec3(0.052, 0.105, 0.200), vec3(0.22, 0.31, 0.46), height);
    vec3 sunlight = vec3(2.26, 2.15, 2.04) * direct * (0.76 + 0.50 * height);
    vec3 scattering = sunlight + ambient + vec3(0.26, 0.22, 0.16) * phase;
    vec3 radiance = mix(scattering, cloudHaze, distanceHaze * 0.72);
    float alpha = 1.0 - exp(-density * segment * 0.026);
    clouds += transmittance * alpha * radiance;
    transmittance *= 1.0 - alpha;
    if (transmittance < 0.018) {
      break;
    }
  }

  return mix(background, background * transmittance + clouds, layerFade);
}

void main() {
  vec4 point = u_inverseViewProjection * vec4(v_clip, 1.0, 1.0);
  // Homogeneous subtraction avoids even dividing by the far point's small W.
  vec3 direction = normalize(point.xyz - u_eye * point.w);
  out_FragColor = vec4(sqrt(clamp(skyColor(direction) * 0.5, 0.0, 1.0)), 1.0);
}
`;
