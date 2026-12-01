export const skyShader = /* wgsl */ `
const CLOUD_BASE = 690.0;
const CLOUD_HEIGHT = 370.0;
const CLOUD_NOISE_FRAME = mat3x3<f32>(
    vec3<f32>(0.00, 0.80, 0.60),
    vec3<f32>(-0.80, 0.36, -0.48),
    vec3<f32>(-0.60, -0.48, 0.64)
);

fn skyHash4(input: vec4<u32>) -> vec4<f32> {
    var value = input;
    value = (value ^ (value >> vec4<u32>(16u))) * 0x7feb352du;
    value = (value ^ (value >> vec4<u32>(15u))) * 0x846ca68bu;
    value = value ^ (value >> vec4<u32>(16u));
    return vec4<f32>(value & vec4<u32>(0x00ffffffu)) * (1.0 / 16777215.0);
}

fn skyNoise2(point: vec2<f32>) -> f32 {
    let corner = bitcast<vec2<u32>>(vec2<i32>(floor(point)));
    let fx = fract(point);
    let blend = fx * fx * (3.0 - 2.0 * fx);
    let cell = corner.x * 0x9e3779b9u + corner.y * 0x85ebca6bu;
    let values = skyHash4(cell + vec4<u32>(0u, 0x9e3779b9u, 0x85ebca6bu, 0x24234424u));
    return mix(mix(values.x, values.y, blend.x), mix(values.z, values.w, blend.x), blend.y);
}

fn skyNoise3(point: vec3<f32>) -> f32 {
    let corner = bitcast<vec3<u32>>(vec3<i32>(floor(point)));
    let fx = fract(point);
    let blend = fx * fx * (3.0 - 2.0 * fx);
    let cell = corner.x * 0x9e3779b9u + corner.y * 0x85ebca6bu + corner.z * 0xc2b2ae35u;
    let offset = vec4<u32>(0u, 0x9e3779b9u, 0x85ebca6bu, 0x24234424u);
    let nearPlane = skyHash4(cell + offset);
    let farPlane = skyHash4(cell + offset + 0xc2b2ae35u);
    let values = mix(nearPlane, farPlane, blend.z);
    return mix(mix(values.x, values.y, blend.x), mix(values.z, values.w, blend.x), blend.y);
}

fn clearSkyColor(direction: vec3<f32>) -> vec3<f32> {
    let height = max(direction.y, 0.0);
    let sunCosine = clamp(dot(direction, scene.sunWind.xyz), 0.0, 1.0);
    let zenith = vec3<f32>(0.010, 0.095, 0.340);
    let horizon = vec3<f32>(0.159, 0.425, 0.730);
    let haze = exp(-height * 5.8);
    let air = mix(zenith, horizon, haze);
    let glow = vec3<f32>(1.0, 0.73, 0.46) * exp((sunCosine - 1.0) * 14.0) * 0.18;
    let disk = vec3<f32>(15.0, 12.6, 9.6) * exp((sunCosine - 1.0) * 71000.0);
    let lowerHemisphere = exp(direction.y * 9.0);
    let belowHorizon = mix(vec3<f32>(0.023, 0.058, 0.095), horizon, lowerHemisphere);
    return select(air, belowHorizon, direction.y < 0.0) + glow + disk;
}

fn cloudDensity(point: vec3<f32>, amount: f32, detail: f32) -> f32 {
    let height = (point.y - CLOUD_BASE) / CLOUD_HEIGHT;
    if (height <= 0.0 || height >= 1.0) {
        return 0.0;
    }

    let weatherUV = point.xz * 0.00118 + vec2<f32>(7.7, -1.4);
    let weather = skyNoise2(weatherUV) * 0.76
        + skyNoise2(weatherUV * 2.07 + vec2<f32>(15.4, 21.3)) * 0.24;
    let coverage = smoothstep(0.735 - amount * 0.43, 0.91 - amount * 0.38, weather);
    if (coverage < 0.07) {
        return 0.0;
    }

    let profile = smoothstep(0.0, 0.21, height) * (1.0 - smoothstep(0.46, 1.0, height));
    let uvw = point * vec3<f32>(0.00405, 0.00535, 0.00405) + vec3<f32>(8.9, -0.94, 0.4);
    let rotated = CLOUD_NOISE_FRAME * uvw;
    let body = skyNoise3(uvw) * 0.67 + skyNoise3(rotated * 2.10 + vec3<f32>(5.1, 9.7, -3.5)) * 0.23;
    let shape = body + 0.10 * skyNoise3(rotated * 4.23 + vec3<f32>(-3.9, 8.2, 5.5));
    let threshold = 0.468 + (1.0 - coverage) * 0.233 + (1.0 - profile) * 0.31;
    if (shape < threshold - 0.035) {
        return 0.0;
    }

    let billows = detail * 0.062 * (skyNoise3(rotated * 8.61 + vec3<f32>(-5.0, 2.4, 8.3)) - 0.5);
    return smoothstep(threshold, threshold + 0.202, shape + billows);
}

fn skyColor(direction: vec3<f32>) -> vec3<f32> {
    var background = clearSkyColor(direction);
    let amount = clamp(scene.options.w, 0.0, 1.0);
    if (amount < 0.01 || abs(direction.y) < 0.016) {
        return background;
    }

    let drift = scene.eyeTime.w * (1.0 + scene.sunWind.w * 1.4);
    let origin = scene.eyeTime.xyz + vec3<f32>(drift, 0.0, drift * 0.38);
    let lowHit = (CLOUD_BASE - origin.y) / direction.y;
    let highHit = (CLOUD_BASE + CLOUD_HEIGHT - origin.y) / direction.y;
    let entry = max(0.0, min(lowHit, highHit));
    let exit = min(entry + 1950.0, max(lowHit, highHit));
    if (exit <= entry) {
        return background;
    }

    // The high layer is stretched along the wind and remains thin near the horizon.
    let highRay = (1970.0 - origin.y) / direction.y;
    if (highRay > 0.0 && highRay < 21000.0) {
        let highUV = (origin.xz + highRay * direction.xz) * vec2<f32>(0.00046, 0.00120);
        let streaks = skyNoise2(highUV) * 0.71 + 0.29 * skyNoise2(highUV * 2.13 + 5.1);
        let cirrus = smoothstep(0.62, 0.89, streaks) * (1.0 - smoothstep(11200.0, 21000.0, highRay));
        background = mix(background, vec3<f32>(0.55, 0.71, 0.85), cirrus * amount * 0.28);
    }

    let layerFade = 1.0 - smoothstep(3400.0, 7300.0, entry);
    if (layerFade < 0.001) {
        return background;
    }

    let path = exit - entry;
    let stepSize = clamp(path / 10.0, 27.0, 36.0);
    let steps = u32(ceil(path / stepSize));
    let detail = 1.0 - smoothstep(2000.0, 5900.0, entry);
    let distanceHaze = 1.0 - exp(-entry * 0.000068);
    let cloudHaze = vec3<f32>(0.207, 0.432, 0.700);
    let phase = pow(max(dot(direction, scene.sunWind.xyz), 0.0), 5.0);
    let offset = mix(0.22, 0.78, skyNoise2(direction.xy * 1130.0));
    var transmittance = 1.0;
    var clouds = vec3<f32>(0.0);

    for (var index = 0u; index < steps; index += 1u) {
        let start = f32(index) * stepSize;
        let segment = min(path - start, stepSize);
        let position = origin + direction * (entry + start + offset * segment);
        let density = cloudDensity(position, amount, detail);
        if (density < 0.007) {
            continue;
        }

        // A forward density probe approximates the local shadow cast by the next billow.
        let sunward = cloudDensity(position + scene.sunWind.xyz * 76.0, amount, 0.0);
        let height = clamp((position.y - CLOUD_BASE) / CLOUD_HEIGHT, 0.0, 1.0);
        let direct = exp(-2.47 * (density * 0.43 + sunward * 1.31));
        let ambient = mix(vec3<f32>(0.052, 0.105, 0.200), vec3<f32>(0.22, 0.31, 0.46), height);
        let sunlight = vec3<f32>(2.26, 2.15, 2.04) * direct * (0.76 + 0.50 * height);
        let scattering = sunlight + ambient + vec3<f32>(0.26, 0.22, 0.16) * phase;
        let radiance = mix(scattering, cloudHaze, distanceHaze * 0.72);
        let alpha = 1.0 - exp(-density * segment * 0.026);
        clouds += transmittance * alpha * radiance;
        transmittance *= 1.0 - alpha;
        if (transmittance < 0.018) {
            break;
        }
    }

    return mix(background, background * transmittance + clouds, layerFade);
}

struct SkyVertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) clip: vec2<f32>,
};

@vertex
fn skyVertex(@builtin(vertex_index) index: u32) -> SkyVertexOutput {
    let corners = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
    var output: SkyVertexOutput;
    output.position = vec4<f32>(corners[index], 1.0, 1.0);
    output.clip = corners[index];
    return output;
}

@fragment
fn skyFragment(input: SkyVertexOutput) -> @location(0) vec4<f32> {
    let point = scene.inverseViewProjection * vec4<f32>(input.clip, 1.0, 1.0);
    // Homogeneous subtraction also works if the far plane is at infinity.
    let direction = normalize(point.xyz - scene.eyeTime.xyz * point.w);
    return vec4<f32>(skyColor(direction), 1.0);
}
`;
