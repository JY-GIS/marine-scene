export const presets = {
  bay: { eye: [35, 77, 487], target: [-10, 70, -138] },
  surface: { eye: [21, 2.55, -73], target: [-148, 22, 28] },
  shore: { eye: [29, 6.85, -146], target: [-158, 10, -76] },
  waterline: { eye: [19, 0.07, -81], target: [-150, 5, 28] },
  dive: { eye: [-29, -2.75, -89], target: [1, -13, -73] },
};

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const mix = (start, end, fraction) => start + (end - start) * fraction;

export function direction(yaw, pitch) {
  const horizontal = Math.cos(pitch);
  return [Math.sin(yaw) * horizontal, Math.sin(pitch), -Math.cos(yaw) * horizontal];
}

export function pose({ eye, target }) {
  const [x, y, z] = target.map((value, index) => value - eye[index]);
  return { eye: [...eye], yaw: Math.atan2(x, -z), pitch: Math.atan2(y, Math.hypot(x, z)) };
}

function interpolatePose(from, to, amount) {
  const deltaYaw = Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw));
  return {
    eye: from.eye.map((coordinate, index) => mix(coordinate, to.eye[index], amount)),
    yaw: from.yaw + deltaYaw * amount,
    pitch: mix(from.pitch, to.pitch, amount),
  };
}

export function flightPath(from, to, reducedMotion) {
  const poses = [from];
  const [low, high] = [from.eye[1], to.eye[1]].sort((a, b) => a - b);
  if (low < 1.0 && high > 4.0) {
    // Reach shallow open water first, then take the final low leg across the surface.
    const approach = pose(presets.waterline);
    approach.eye[1] = 1.8;
    poses.push(approach);
  }
  poses.push(to);

  let duration = 0;
  const legs = poses.slice(1).map((end, index) => {
    const start = poses[index];
    const metres = Math.hypot(...start.eye.map((coordinate, axis) => coordinate - end.eye[axis]));
    const crossing = Math.min(start.eye[1], end.eye[1]) < 1.0 && Math.max(start.eye[1], end.eye[1]) <= 4.0;
    const length = crossing
      ? (reducedMotion ? 600 : clamp(1550 + metres * 13, 1550, 2350))
      : (reducedMotion ? 140 : clamp(1150 + metres * 3.8, 1250, 3250));
    const leg = { start, end, begin: duration, duration: length };
    duration += length;
    return leg;
  });
  return { legs, duration };
}

export function flightPose({ legs, duration }, elapsed) {
  if (elapsed >= duration) return legs.at(-1).end;
  const leg = legs.find(segment => elapsed < segment.begin + segment.duration);
  const fraction = clamp((elapsed - leg.begin) / leg.duration, 0, 1);
  return interpolatePose(leg.start, leg.end, fraction * fraction * (3 - 2 * fraction));
}
