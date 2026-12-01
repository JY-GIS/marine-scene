export const swells = [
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
