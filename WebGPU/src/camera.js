const radians = Math.PI / 180;

export const presets = {
  bay: { eye: [35, 77, 487], target: [-10, 70, -138] },
  surface: { eye: [21, 2.55, -73], target: [-148, 22, 28] },
  shore: { eye: [29, 6.85, -146], target: [-158, 10, -76] },
  waterline: { eye: [19, 0.07, -81], target: [-150, 5, 28] },
  dive: { eye: [-29, -2.75, -89], target: [1, -13, -73] },
};

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const mix = (start, end, fraction) => start + (end - start) * fraction;
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function direction(yaw, pitch) {
  const horizontal = Math.cos(pitch);
  return [Math.sin(yaw) * horizontal, Math.sin(pitch), -Math.cos(yaw) * horizontal];
}

export function pose({ eye, target }) {
  const [x, y, z] = target.map((value, index) => value - eye[index]);
  return { eye: [...eye], yaw: Math.atan2(x, -z), pitch: Math.atan2(y, Math.hypot(x, z)) };
}

export function interpolatePose(from, to, amount) {
  const deltaYaw = Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw));
  return {
    eye: from.eye.map((coordinate, index) => mix(coordinate, to.eye[index], amount)),
    yaw: from.yaw + deltaYaw * amount,
    pitch: mix(from.pitch, to.pitch, amount),
  };
}

function multiply(left, right) {
  const result = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      for (let index = 0; index < 4; index++) {
        result[column * 4 + row] += left[index * 4 + row] * right[column * 4 + index];
      }
    }
  }
  return result;
}

export function cameraMatrices(camera, aspect) {
  const { eye, yaw, pitch } = camera;
  const forward = direction(yaw, pitch);
  const right = [Math.cos(yaw), 0, Math.sin(yaw)];
  const up = [-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch)];
  const dotEye = (axis) => axis[0] * eye[0] + axis[1] * eye[1] + axis[2] * eye[2];
  const view = [
    right[0], up[0], -forward[0], 0,
    right[1], up[1], -forward[1], 0,
    right[2], up[2], -forward[2], 0,
    -dotEye(right), -dotEye(up), dotEye(forward), 1,
  ];
  const inverseView = [...right, 0, ...up, 0, ...forward.map(value => -value), 0, ...eye, 1];

  const focal = 1 / Math.tan((aspect < 1 ? 68 : 54) * radians / 2);
  const near = 0.14;
  const far = 3650;
  const a = far / (near - far);
  const b = near * a;
  const projection = [
    focal / aspect, 0, 0, 0,
    0, focal, 0, 0,
    0, 0, a, -1,
    0, 0, b, 0,
  ];
  const inverseProjection = [
    aspect / focal, 0, 0, 0,
    0, 1 / focal, 0, 0,
    0, 0, 0, 1 / b,
    0, 0, -1, a / b,
  ];

  const viewProjection = multiply(projection, view);
  const inverseViewProjection = multiply(inverseView, inverseProjection);
  const reflectionProjection = viewProjection.slice();
  const inverseReflectionProjection = inverseViewProjection.slice();
  for (let index = 0; index < 4; index++) {
    reflectionProjection[4 + index] *= -1;
    inverseReflectionProjection[index * 4 + 1] *= -1;
  }
  return { viewProjection, inverseViewProjection, reflectionProjection, inverseReflectionProjection };
}
