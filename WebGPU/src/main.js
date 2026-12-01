import { clamp, direction, flightPath, flightPose, pose, presets } from './camera.js';
import { createRenderer } from './cesium-renderer.js';
import { terrainHeight } from './terrain.js';
import { sampleWaterHeight } from './water-glsl.js';

const byId = id => document.getElementById(id);
const viewport = byId('scene');
const viewButtons = [...document.querySelectorAll('[data-view]')];
const tourButton = byId('tour');
const elevation = byId('elevation-value');
const settingsPanel = byId('settings');
const settingsToggle = byId('settings-toggle');
const fullscreenButton = byId('fullscreen');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const defaults = { wind: 0.58, waves: 0.66, clouds: 0.61, quality: 'standard' };
const settings = { ...defaults };
const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight']);
const keys = new Set();
const tourRoute = ['bay', 'shore', 'surface', 'waterline', 'dive', 'waterline', 'bay'];
let camera = pose(presets.bay);
let activeView = 'bay';
let waterlineWeight = 0;
let animation;
let tour;
let drag;
let renderer;
let frameId;
let firstFrame;
let lastFrame;
let lastElevation;

function selectView(view) {
  activeView = view;
  for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
}

function flyTo(view, time) {
  const route = flightPath(camera, pose(presets[view]), reducedMotion.matches);
  animation = { ...route, start: time };
  selectView(view);
  return route.duration;
}

function stopTour() {
  tour = null;
  tourButton.setAttribute('aria-pressed', 'false');
  tourButton.querySelector('span').textContent = '巡游';
}

function interruptCamera() {
  stopTour();
  animation = null;
  selectView('');
}

for (const button of viewButtons) {
  button.addEventListener('click', () => {
    stopTour();
    flyTo(button.dataset.view, performance.now());
  });
}

tourButton.addEventListener('click', () => {
  if (tour) {
    stopTour();
    return;
  }
  tour = { index: 0, next: performance.now() };
  tourButton.setAttribute('aria-pressed', 'true');
  tourButton.querySelector('span').textContent = '暂停';
});

function setSettingsOpen(open) {
  settingsPanel.hidden = !open;
  settingsToggle.setAttribute('aria-expanded', String(open));
}

settingsToggle.addEventListener('click', () => setSettingsOpen(settingsPanel.hidden));
for (const name of ['wind', 'waves', 'clouds']) {
  const input = byId(name);
  input.addEventListener('input', () => {
    settings[name] = input.valueAsNumber / 100;
    byId(`${name}-value`).value = `${input.value}%`;
  });
}
byId('quality').addEventListener('change', event => { settings.quality = event.target.value; });
byId('reset-settings').addEventListener('click', () => {
  Object.assign(settings, defaults);
  for (const name of ['wind', 'waves', 'clouds']) {
    const amount = Math.round(settings[name] * 100);
    byId(name).value = amount;
    byId(`${name}-value`).value = `${amount}%`;
  }
  byId('quality').value = settings.quality;
});

fullscreenButton.hidden = !document.fullscreenEnabled;
fullscreenButton.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (error) {
    console.warn(error);
  }
});
document.addEventListener('fullscreenchange', () => {
  const label = document.fullscreenElement ? '退出全屏' : '全屏';
  fullscreenButton.title = label;
  fullscreenButton.setAttribute('aria-label', label);
});

viewport.addEventListener('pointerdown', event => {
  if (event.target !== renderer?.canvas || drag || event.button !== 0) return;
  viewport.setPointerCapture(event.pointerId);
  renderer.canvas.focus({ preventScroll: true });
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
viewport.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  interruptCamera();
  camera.yaw -= (event.clientX - drag.x) * 0.004;
  camera.pitch = clamp(camera.pitch + (event.clientY - drag.y) * 0.004, -1.49, 1.49);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  viewport.addEventListener(eventName, event => { if (drag?.id === event.pointerId) drag = null; });
}

function boundCamera() {
  const [x, y, z] = camera.eye;
  const east = clamp(x, -960, 960);
  const south = clamp(z, -545, 1080);
  camera.eye = [east, clamp(y, terrainHeight(east, south) + 0.65, 680), south];
}

viewport.addEventListener('wheel', event => {
  if (event.target !== renderer?.canvas) return;
  event.preventDefault();
  interruptCamera();
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
  const travel = clamp(-pixels, -180, 180) * clamp(Math.abs(camera.eye[1]) * 0.005, 0.045, 1.2);
  const forward = direction(camera.yaw, camera.pitch);
  camera.eye = camera.eye.map((coordinate, index) => coordinate + forward[index] * travel);
  boundCamera();
}, { passive: false });

window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !settingsPanel.hidden) {
    setSettingsOpen(false);
    settingsToggle.focus();
  }
  if (!renderer || !movementKeys.has(event.code) || event.target.matches?.('input,select,textarea') || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());

function moveWithKeyboard(delta) {
  const axis = (positive, negative) => Number(keys.has(positive)) - Number(keys.has(negative));
  const forward = axis('KeyW', 'KeyS');
  const right = axis('KeyD', 'KeyA');
  const up = axis('KeyE', 'KeyQ');
  if (!forward && !right && !up) return;
  interruptCamera();
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const speed = clamp(4.5 + Math.abs(camera.eye[1]) * 0.57, 6, 90) * (sprint ? 2.6 : 1);
  const step = delta * speed / Math.hypot(forward, right, up);
  const heading = direction(camera.yaw, camera.pitch);
  camera.eye[0] += (heading[0] * forward + Math.cos(camera.yaw) * right) * step;
  camera.eye[1] += (heading[1] * forward + up * 0.68) * step;
  camera.eye[2] += (heading[2] * forward + Math.sin(camera.yaw) * right) * step;
  boundCamera();
}

function displayError(error) {
  if (document.body.dataset.state === 'error') return;
  document.body.dataset.state = 'error';
  console.error(error);
  cancelAnimationFrame(frameId);
  renderer?.dispose();
  setSettingsOpen(false);
  byId('status-title').textContent = '海湾场景无法启动';
  byId('status-detail').textContent = error.message || String(error);
  byId('status-detail').hidden = false;
  byId('retry').hidden = false;
}
byId('retry').addEventListener('click', () => location.reload());

function frame(timestamp) {
  try {
    firstFrame ??= timestamp;
    const delta = Math.min(0.05, (timestamp - (lastFrame ?? timestamp)) / 1000);
    lastFrame = timestamp;
    if (tour && timestamp >= tour.next) {
      const view = tourRoute[tour.index++];
      if (view) tour.next = timestamp + flyTo(view, timestamp) + (view === 'waterline' ? 2700 : 3900);
      else stopTour();
    }
    if (animation) {
      const elapsed = timestamp - animation.start;
      camera = flightPose(animation, elapsed);
      boundCamera();
      if (elapsed >= animation.duration) animation = null;
    }
    moveWithKeyboard(delta);
    const time = (timestamp - firstFrame) / 1000;
    waterlineWeight += (Number(activeView === 'waterline') - waterlineWeight) * (1 - Math.exp(-delta * 8));
    const [x, y, z] = camera.eye;
    const localWave = sampleWaterHeight(x, z, time, settings.wind, settings.waves);
    const viewCamera = { ...camera, eye: [x, y + localWave * waterlineWeight, z] };
    const height = `${viewCamera.eye[1].toFixed(1)} m`;
    if (height !== lastElevation) {
      elevation.textContent = height;
      lastElevation = height;
    }
    const ready = renderer.render(viewCamera, settings, time);
    if (ready && document.body.dataset.state === 'loading') document.body.dataset.state = 'ready';
    if (document.body.dataset.state !== 'error') frameId = requestAnimationFrame(frame);
  } catch (error) {
    displayError(error);
  }
}

window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  cancelAnimationFrame(frameId);
  renderer?.dispose();
});

try {
  renderer = createRenderer(viewport, displayError);
  if (document.body.dataset.state === 'error') renderer.dispose();
  else frameId = requestAnimationFrame(frame);
} catch (error) {
  displayError(error);
}
