import { clearSkyGLSL } from './sky-glsl.js';
import { swells } from './waves.js';

export { sampleWaterHeight } from './waves.js';

export const waterFragment = /* glsl */ `
precision highp sampler2D;

uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform sampler2D u_reflection;
uniform mat4 u_viewProjection;
uniform mat4 u_reflectionProjection;
uniform mat4 u_inverseViewProjection;
uniform vec3 u_eye;
uniform vec4 u_sunWind;
uniform vec2 u_viewport;
uniform float u_time;
uniform float u_waves;
in vec2 v_textureCoordinates;

${clearSkyGLSL}

const vec3 WATER_UP = vec3(0.0, 1.0, 0.0);
const vec4 SWELLS[${swells.length}] = vec4[](
  ${swells.map(wave => `vec4(${wave.map(value => value.toFixed(3)).join(', ')})`).join(',\n  ')}
);
const vec4 RIPPLES[10] = vec4[](
  vec4( 0.808,  0.589,  1.16, 0.15),
  vec4( 0.313,  0.950,  1.65, 0.12),
  vec4( 0.765,  0.644,  2.1, 0.11),
  vec4( 0.494,  0.870,  3.4, 0.13),
  vec4( 0.943,  0.333,  4.7, 0.10),
  vec4(-0.287,  0.958,  6.3, 0.085),
  vec4( 0.603,  0.798,  8.8, 0.078),
  vec4(-0.726,  0.688, 11.4, 0.064),
  vec4( 0.974, -0.226, 15.6, 0.051),
  vec4( 0.121,  0.993, 23.0, 0.044)
);

float swellScale() {
  return u_waves * mix(0.65, 1.35, u_sunWind.w);
}

float wavePhase(vec2 p, vec4 wave, int index) {
  return dot(p, wave.xy) * wave.z - u_time * sqrt(wave.z * 9.81) + float(index) * 1.81;
}

float waterHeight(vec2 p, float amplitudeScale) {
  float height = 0.0;
  for (int i = 0; i < SWELLS.length(); ++i) {
    vec4 wave = SWELLS[i];
    height += wave.w * sin(wavePhase(p, wave, i));
  }
  return height * amplitudeScale;
}

float surfaceOffset(vec3 eye, vec3 ray, float travel, float scale, float side) {
  vec3 p = eye + ray * travel;
  float fade = 1.0 - smoothstep(70.0, 375.0, travel);
  return (p.y - waterHeight(p.xz, scale * fade)) * side;
}

float refineSurface(vec3 eye, vec3 ray, vec2 window, vec2 offsets, float scale, float side) {
  // The bracket preserves the crossing at grazing incidence even where Newton steps would diverge.
  for (int i = 0; i < 5; ++i) {
    float fraction = clamp(offsets.x / max(offsets.x - offsets.y, 0.00001), 0.12, 0.88);
    float candidate = mix(window.x, window.y, fraction);
    float offset = surfaceOffset(eye, ray, candidate, scale, side);
    if (abs(offset) < 0.002) return candidate;
    if (offset > 0.0) {
      window.x = candidate;
      offsets.x = offset;
    } else {
      window.y = candidate;
      offsets.y = offset;
    }
  }
  return mix(window.x, window.y, clamp(offsets.x / max(offsets.x - offsets.y, 0.00001), 0.0, 1.0));
}

float waterSurface(vec3 eye, vec3 ray, float maximum, bool submerged, float scale) {
  float side = submerged ? -1.0 : 1.0;
  float amplitude = 0.86 * scale + 0.015;
  float slope = 0.28 * scale * length(ray.xz);
  float low = 0.0;
  float high = maximum - 0.015;
  if (abs(ray.y) > 0.000015) {
    float meanPlane = -eye.y / ray.y;
    float halfLength = amplitude / abs(ray.y);
    low = max(low, meanPlane - halfLength);
    high = min(high, meanPlane + halfLength);
    // The distant ocean converges to the flat reference plane.
    if (low >= 375.0) return ray.y * side < 0.0 && meanPlane < high ? meanPlane : -1.0;
  } else if (abs(eye.y) > amplitude) {
    return -1.0;
  }
  if (high <= low) return -1.0;

  float left = surfaceOffset(eye, ray, low, scale, side);
  if (left < 0.0) return low;
  if (abs(ray.y) > slope + 0.018) {
    if (ray.y * side >= 0.0) return -1.0;
    float right = surfaceOffset(eye, ray, high, scale, side);
    return right <= 0.0 ? refineSurface(eye, ray, vec2(low, high), vec2(left, right), scale, side) : -1.0;
  }

  // Within the swell slab, take steps bounded by the maximum rate of change of the surface.
  // This keeps the nearest crest continuous when the lens travels just above or under it.
  float rate = abs(ray.y) + slope + 0.018;
  for (int i = 0; i < 20; ++i) {
    float next = min(high, low + clamp(left / rate * 0.90, 0.11, 14.0));
    float offset = surfaceOffset(eye, ray, next, scale, side);
    if (offset <= 0.0) return refineSurface(eye, ray, vec2(low, next), vec2(left, offset), scale, side);
    if (next >= high) return -1.0;
    low = next;
    left = offset;
  }
  float right = surfaceOffset(eye, ray, high, scale, side);
  return right <= 0.0 ? refineSurface(eye, ray, vec2(low, high), vec2(left, right), scale, side) : -1.0;
}

vec3 waterNormal(vec2 p, float travel, float pixelSpan, float scale) {
  vec2 slope = vec2(0.0);
  for (int i = 0; i < SWELLS.length(); ++i) {
    vec4 wave = SWELLS[i];
    slope += wave.xy * wave.z * wave.w * cos(wavePhase(p, wave, i));
  }
  slope *= scale;
  float wind = mix(0.26, 1.48, u_sunWind.w) * mix(0.30, 1.0, u_waves);
  float group = 0.63 + 0.37 * sin(dot(p, vec2(0.13, -0.097)) + u_time * 0.85)
    * sin(dot(p, vec2(0.05, 0.21)) - u_time * 0.59);
  for (int i = 0; i < RIPPLES.length(); ++i) {
    vec4 wave = RIPPLES[i];
    float phase = wavePhase(p, wave, i) + 0.59 * sin(dot(p, wave.yx) * 0.24 + 0.39 * u_time);
    float bandWeight = 1.0 - smoothstep(0.65, 2.9, wave.z * pixelSpan);
    slope += wave.xy * wave.w * (cos(phase) + 0.18 * cos(phase * 2.0)) * bandWeight * wind * group;
  }
  slope *= 1.0 - smoothstep(410.0, 1850.0, travel);
  return normalize(vec3(-slope.x, 1.0, -slope.y));
}

vec3 unproject(vec2 uv, float depth) {
  vec4 world = u_inverseViewProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  return world.xyz / world.w;
}

vec2 project(vec3 point, mat4 matrix) {
  vec4 clip = matrix * vec4(point, 1.0);
  return clip.xy / max(clip.w, 0.001) * 0.5 + 0.5;
}

bool validUV(vec2 uv) {
  return all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)));
}

float depthAt(vec2 uv) {
  return czm_readDepth(depthTexture, uv);
}

vec3 readLinear(sampler2D source, vec2 uv) {
  vec3 encoded = textureLod(source, uv, 0.0).rgb;
  return encoded * encoded * 2.0;
}

vec3 lightInWater(vec3 color, float metres, float vertical) {
  vec3 transmittance = exp(-vec3(0.195, 0.082, 0.041) * metres);
  vec3 ambient = mix(vec3(0.0018, 0.012, 0.041), vec3(0.004, 0.062, 0.107), vertical);
  return color * transmittance + ambient * (1.0 - transmittance);
}

vec3 motes(vec3 eye, vec3 ray, float maximum) {
  float spark = 0.0;
  for (int i = 0; i < 5; ++i) {
    float travel = 3.4 + float(i * i) * 2.4;
    if (travel > maximum) break;
    vec3 p = eye + ray * travel;
    vec3 grid = vec3(p.x, p.y - u_time * 0.24, p.z) * 0.85;
    vec3 cell = floor(grid);
    float hash = fract(sin(dot(cell, vec3(33.38, 97.07, 47.11))) * 4271.93);
    vec3 location = fract(hash * vec3(67.19, 91.71, 73.38)) * 0.56 + 0.22;
    vec3 offset = (location - fract(grid)) / 0.85;
    float centreDistance = length(offset - ray * dot(offset, ray));
    float radius = mix(0.0055, 0.023, hash * hash);
    float blur = max(0.001, travel / u_viewport.y * 0.43);
    float point = 1.0 - smoothstep(radius * 0.55, radius + blur, centreDistance);
    float ring = point * smoothstep(radius * 0.31, radius * 0.69, centreDistance);
    spark += mix(point, ring, smoothstep(0.88, 0.96, hash))
      * exp(-travel * 0.048) * smoothstep(0.55, 0.93, hash);
  }
  return spark * vec3(0.069, 0.32, 0.38);
}

vec3 grade(vec3 color) {
  vec3 exposed = max(color, vec3(0.0)) * vec3(1.07, 1.055, 1.09);
  vec3 mapped = exposed * (1.0 + exposed * 0.19) / (1.0 + exposed * (0.37 + exposed * 0.21));
  vec3 srgb = mix(12.92 * mapped, 1.055 * pow(mapped, vec3(1.0 / 2.4)) - 0.055,
    greaterThan(mapped, vec3(0.0031308)));
  return clamp(srgb, 0.0, 1.0);
}

vec3 underwaterSurface(vec3 eye, vec3 ray, vec3 p, vec3 n, float travel, float scatter) {
  vec3 escapeRay = refract(ray, -n, 1.333);
  float insideCos = clamp(dot(ray, n), 0.0, 1.0);
  vec3 reflectedRay = reflect(ray, -n);
  vec3 seaGlow = vec3(0.0016, 0.038, 0.075);
  vec3 windowColor = seaGlow * (0.60 + 0.40 * abs(reflectedRay.y));
  if (dot(escapeRay, escapeRay) > 0.5) {
    vec2 exitUV = project(p + escapeRay * 250.0, u_viewProjection);
    vec3 dryView = clearSkyColor(escapeRay);
    if (validUV(exitUV)) {
      float dryDepth = depthAt(exitUV);
      if (dryDepth >= 0.999998 || unproject(exitUV, dryDepth).y > 0.02) dryView = readLinear(colorTexture, exitUV);
    }
    float boundary = 0.023 + 0.977 * pow(1.0 - insideCos, 5.0);
    windowColor = mix(dryView * vec3(0.48, 0.94, 1.0), windowColor, boundary);
  }
  return lightInWater(windowColor, travel, scatter) + motes(eye, ray, travel);
}

vec3 airSideSurface(vec3 ray, vec3 p, vec3 n, float travel, vec3 base, vec3 ground, bool hasGround) {
  vec3 farRay = reflect(ray, n);
  vec3 flatRay = reflect(ray, WATER_UP);
  vec3 planePoint = vec3(p.x, 0.0, p.z);
  float anchor = mix(25.0, 130.0, smoothstep(15.0, 260.0, travel));
  vec2 offset = (project(planePoint + farRay * anchor, u_reflectionProjection)
    - project(planePoint + flatRay * anchor, u_reflectionProjection)) * 0.55;
  vec2 reflectionUV = project(planePoint, u_reflectionProjection) + clamp(offset, -0.25, 0.25);
  vec2 border = min(reflectionUV, 1.0 - reflectionUV);
  float edge = smoothstep(0.0, 0.065, min(border.x, border.y));
  vec3 reflected = mix(clearSkyColor(farRay), readLinear(u_reflection, clamp(reflectionUV, 0.0, 1.0)), edge);

  vec3 bottom = vec3(0.002, 0.014, 0.029);
  float path = 155.0;
  float depth = 50.0;
  if (hasGround && ground.y < 0.75) {
    vec3 refraction = refract(ray, n, 1.0 / 1.333);
    depth = max(0.0, p.y - ground.y);
    path = depth / max(0.20, -refraction.y);
    vec3 hit = p + refraction * path;
    vec2 distortedUV = project(mix(ground, hit, 0.52), u_viewProjection);
    bottom = base;
    if (validUV(distortedUV)) {
      float distortedDepth = depthAt(distortedUV);
      if (distortedDepth < 0.999998 && unproject(distortedUV, distortedDepth).y < 0.35) {
        bottom = readLinear(colorTexture, distortedUV);
      }
    }
  }

  float viewCos = clamp(dot(n, -ray), 0.0, 1.0);
  float fresnel = 0.023 + 0.977 * pow(1.0 - viewCos, 5.0);
  float clarity = exp(-depth * 0.141);
  vec3 glow = mix(vec3(0.0026, 0.024, 0.064), vec3(0.007, 0.209, 0.177), clarity);
  vec3 transmittance = exp(-vec3(0.188, 0.081, 0.048) * path);
  vec3 waterBody = bottom * transmittance * vec3(0.70, 0.92, 0.93) + glow * (1.0 - transmittance);
  vec3 h = normalize(u_sunWind.xyz - ray);
  float sheen = max(dot(n, h), 0.0);
  float windLobe = mix(138.0, 49.0, u_sunWind.w);
  float glint = pow(sheen, windLobe) * 2.1 + 0.078 * pow(sheen, 12.0);
  float waveLight = clamp(0.88 + dot(n.xz, vec2(-0.71, 0.45)) * 1.45, 0.59, 1.30);
  vec3 color = mix(waterBody * waveLight, reflected, min(0.98, fresnel + 0.052));
  color += glint * vec3(1.0, 0.89, 0.70);

  float lace = sin(p.x * 0.91 + p.z * 0.52 + sin(p.z * 1.39 - u_time * 1.5))
    * sin(p.z * 1.15 - p.x * 0.39 + sin(p.x * 1.82 + u_time * 0.8));
  float wash = 0.45 + 0.37 * sin(depth * 4.4 - u_time * 2.5 + p.x * 0.27 + sin(p.z * 0.51));
  float foam = (1.0 - smoothstep(0.18, 1.65, depth)) * smoothstep(0.18, 0.80, lace + wash * 0.52)
    * (1.0 - smoothstep(80.0, 340.0, travel));
  color = mix(color, vec3(0.64, 0.79, 0.78), foam * mix(0.22, 0.67, u_sunWind.w));
  float haze = 0.81 * smoothstep(440.0, 3200.0, travel);
  return mix(color, clearSkyColor(vec3(ray.x, 0.018, ray.z)) * 0.72, haze);
}

void main() {
  vec2 uv = v_textureCoordinates;
  vec3 ray = normalize(unproject(uv, 1.0) - u_eye);
  float span = max(length(dFdx(ray)), length(dFdy(ray)));
  float rawDepth = depthAt(uv);
  bool hasGround = rawDepth < 0.999998;
  vec3 ground = hasGround ? unproject(uv, rawDepth) : vec3(0.0);
  float cameraDistance = hasGround ? length(ground - u_eye) : 3500.0;
  float scale = swellScale();

  // A near-lens intersection puts each pixel on its own side of the surface during a crossing.
  float crossing = 1.0 - smoothstep(0.12, 0.90, abs(u_eye.y - waterHeight(u_eye.xz, scale)));
  float lensDistance = min(1.08 * crossing, cameraDistance * 0.22);
  vec3 eye = u_eye + ray * lensDistance;
  float groundDistance = cameraDistance - lensDistance;
  vec3 base = readLinear(colorTexture, uv);
  bool submerged = eye.y < waterHeight(eye.xz, scale);
  float intersection = waterSurface(eye, ray, groundDistance, submerged, scale);
  float scatter = 0.18 + 0.55 * smoothstep(-0.30, 0.90, ray.y);
  vec3 color = base;

  if (intersection >= 0.0) {
    vec3 p = eye + ray * intersection;
    float pixelSpan = span * intersection * min(3.5, 0.55 / max(0.10, abs(ray.y)));
    vec3 n = waterNormal(p.xz, intersection, pixelSpan, scale);
    color = submerged
      ? underwaterSurface(eye, ray, p, n, intersection, scatter)
      : airSideSurface(ray, p, n, intersection, base, ground, hasGround);
  } else if (submerged) {
    color = lightInWater(hasGround ? base : vec3(0.0), groundDistance, scatter);
    color += motes(eye, ray, groundDistance);
  }

  out_FragColor = vec4(grade(color), 1.0);
}
`;
