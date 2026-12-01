const mix = (a, b, amount) => a + (b - a) * amount;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function smooth(low, high, value) {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
}

function bell(value) {
  return Math.exp(-value * value);
}

function randomAt(x, z) {
  let hash = Math.imul(x, 0x16a6b62d) ^ Math.imul(z, 0x4be2d923);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967295;
}

function noise(x, z) {
  const cellX = Math.floor(x);
  const cellZ = Math.floor(z);
  const tx = smooth(0, 1, x - cellX);
  const tz = smooth(0, 1, z - cellZ);
  return mix(
    mix(randomAt(cellX, cellZ), randomAt(cellX + 1, cellZ), tx),
    mix(randomAt(cellX, cellZ + 1), randomAt(cellX + 1, cellZ + 1), tx),
    tz,
  ) * 2 - 1;
}

function hill(x, z, centerX, centerZ, width, length, height) {
  return height * bell((x - centerX) / width) * bell((z - centerZ) / length);
}

function coast(x) {
  const rockiness = smooth(50, 190, Math.abs(x + 24));
  return -104
    - 49 * bell((x + 24) / 102)
    + 176 * bell((x + 251) / 145)
    + 143 * bell((x - 264) / 151)
    + 102 * bell((x - 560) / 185)
    + 92 * bell((x + 670) / 200)
    + rockiness * (22 * noise(x * 0.026, 8.4) + 5 * noise(x * 0.092, 15.1))
    + 2.2 * Math.sin(x * 0.025);
}

// Each stack has an X/Z center, two radii and a height above its submerged base.
const stacks = [
  [92, 82, 36, 27, 38],
  [62, 80, 17, 19, 20],
  [115, 92, 25, 18, 13],
  [121, 65, 18, 16, 12],
  [-223, 97, 23, 17, 11],
  [-203, 87, 17, 13, 6],
  [-177, 94, 12, 12, 4],
  [226, 65, 18, 13, 10],
];

function stackHeight(x, z, centerX, centerZ, width, length, summit) {
  const localX = (x - centerX) / width;
  const localZ = (z - centerZ) / length;
  const radialSquared = localX * localX + localZ * localZ;
  if (radialSquared > 5) return -100;

  const angular = Math.atan2(localZ, localX);
  const roughness = 0.095 * Math.sin(5 * angular + summit)
    + 0.065 * Math.cos(8 * angular - summit)
    + 0.10 * noise(x * 0.14, z * 0.14);
  const radius = Math.sqrt(radialSquared) + roughness;
  const plinth = 13 * (1 - smooth(0.6, 1.56, radius));
  const wall = summit * (1 - smooth(0.50, 1.12, radius));
  const peak = (summit * 0.18 * noise(x * 0.07, z * 0.08) + 3 * noise(x * 0.22, z * 0.22))
    * (1 - smooth(0.15, 1.05, radius));
  return -12 + plinth + wall + peak - 58 * smooth(1.12, 2.23, radius);
}

export function terrainHeight(x, z) {
  const inland = coast(x) - z;
  const rockiness = smooth(38, 182, Math.abs(x + 23 + 11 * noise(x * 0.017, 3.2)));

  // Extend the beach slope smoothly into a shallow shelf before the seabed falls away.
  const shelfLength = mix(105, 45, rockiness) + 15 * noise(x * 0.011, 2.9);
  const shelf = smooth(-shelfLength, 0, inland);
  const deepening = smooth(115, 830, -inland) * 35;
  const reef = noise(x * 0.030, z * 0.038) * 3.7
    + noise(x * 0.071, z * 0.062) * 1.3
    + noise(x * 0.16, z * 0.17) * 0.55;
  let height = -16 * (1 - shelf) - 0.9 * (1 - smooth(-4, 2, inland)) - deepening;
  height += reef * (1 - smooth(-21, 5, inland)) * mix(0.55, 1.20, rockiness);
  height -= 1.9 * bell((inland + 25) / 10) * (1 - rockiness);
  height += 1.5 * bell((inland + 43) / 13) * (1 - rockiness);

  if (inland > -9) {
    const headland = 34 + 18 * noise(x * 0.009, 12.9) + 12 * noise(x * 0.022, 17.2);
    const cliff = smooth(-4, 22 + 9 * noise(x * 0.021, 3.1), inland);
    const beach = 5.5 * smooth(0, 32, inland);
    const furtherInland = smooth(15, 172, inland);
    const hills =
      hill(x, z, -251, -80, 80, 129, 74)
      + hill(x, z, -368, -168, 116, 153, 118)
      + hill(x, z, -511, -252, 164, 179, 165)
      + hill(x, z, 252, -95, 133, 168, 84)
      + hill(x, z, 434, -139, 148, 171, 112)
      + hill(x, z, 647, -235, 208, 221, 141)
      + hill(x, z, -147, -350, 133, 180, 105)
      + hill(x, z, 83, -435, 105, 200, 115)
      + hill(x, z, 282, -562, 133, 190, 142)
      + hill(x, z, -824, -312, 229, 214, 165);
    const brokenGround =
      16 * noise(x * 0.009, z * 0.008)
      + 13 * noise(x * 0.020, z * 0.014)
      + 6 * noise(x * 0.044 + z * 0.017, z * 0.028)
      + 2.2 * noise(x * 0.101, z * 0.083)
      + 0.9 * noise(x * 0.205, z * 0.19);
    const gullyRun = z * 0.046 + 0.6 * noise(x * 0.041, z * 0.029);
    const gullies = noise(x * 0.125 + gullyRun, z * 0.025)
      + 0.44 * noise(x * 0.28 + gullyRun, z * 0.04);
    const faceDetail = (gullies * 5.1 + 4.1 * noise(x * 0.062, z * 0.077))
      * cliff * (1 - 0.60 * furtherInland) * rockiness;
    height += mix(beach, headland * cliff, rockiness) + faceDetail;
    height += furtherInland * (16 + hills * 0.74 + brokenGround)
      + rockiness * cliff * (1 - furtherInland) * hills * 0.17;
  }

  for (const stack of stacks) {
    height = Math.max(height, stackHeight(x, z, ...stack));
  }
  return height;
}

function gridAxis(min, breaks) {
  const axis = [min];
  for (const [end, spacing] of breaks) {
    const start = axis.at(-1);
    const segments = Math.ceil((end - start) / spacing);
    for (let i = 1; i <= segments; i += 1) {
      axis.push(mix(start, end, i / segments));
    }
  }
  return axis;
}

export function buildTerrain() {
  // Spend the vertex budget at the coast, beach and reef. Distant terrain tapers to larger cells.
  const xs = gridAxis(-1240, [[-570, 14], [-345, 5], [352, 3.1], [590, 5], [1240, 14]]);
  const zs = gridAxis(-760, [[-425, 11], [-270, 5], [156, 3.1], [335, 6], [1320, 16]]);
  const width = xs.length;
  const length = zs.length;
  const heights = new Float32Array(width * length);
  const vertices = new Float32Array(width * length * 6);
  const indices = new Uint32Array((width - 1) * (length - 1) * 6);

  for (let row = 0; row < length; row += 1) {
    for (let col = 0; col < width; col += 1) {
      heights[row * width + col] = terrainHeight(xs[col], zs[row]);
    }
  }

  let triangle = 0;
  for (let row = 0; row < length; row += 1) {
    const north = Math.max(0, row - 1);
    const south = Math.min(length - 1, row + 1);
    for (let col = 0; col < width; col += 1) {
      const west = Math.max(0, col - 1);
      const east = Math.min(width - 1, col + 1);
      const index = row * width + col;
      const offset = index * 6;
      const dx = (heights[row * width + east] - heights[row * width + west]) / (xs[east] - xs[west]);
      const dz = (heights[south * width + col] - heights[north * width + col]) / (zs[south] - zs[north]);
      const normalScale = 1 / Math.hypot(dx, 1, dz);
      vertices[offset] = xs[col];
      vertices[offset + 1] = heights[index];
      vertices[offset + 2] = zs[row];
      vertices[offset + 3] = -dx * normalScale;
      vertices[offset + 4] = normalScale;
      vertices[offset + 5] = -dz * normalScale;

      if (row < length - 1 && col < width - 1) {
        indices[triangle++] = index;
        indices[triangle++] = index + width;
        indices[triangle++] = index + 1;
        indices[triangle++] = index + width;
        indices[triangle++] = index + width + 1;
        indices[triangle++] = index + 1;
      }
    }
  }

  return { vertices, indices };
}
