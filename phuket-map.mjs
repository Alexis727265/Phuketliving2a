import {bounds, loadTerrain, makeFlatRenderer, makeTerrainRenderer, project} from './phuket-terrain.mjs';

// These markers represent approximate neighborhood centers, not listing locations.
const locations = [
  ['Bang Tao', 98.296, 7.988], ['Phuket Town', 98.395, 7.883], ['Patong', 98.299, 7.901],
  ['Rawai', 98.325, 7.776], ['Mai Khao', 98.302, 8.162], ['Pa Klok', 98.403, 8.026],
  ['Chalong', 98.351, 7.839], ['Kamala', 98.284, 7.953], ['Nai Yang', 98.300, 8.091],
  ['Kata', 98.300, 7.818], ['Thalang', 98.335, 8.037], ['Cape Panwa', 98.408, 7.808],
  ['Kathu', 98.336, 7.917], ['Layan', 98.288, 8.034], ['Ko Kaeo', 98.390, 7.955],
  ['Karon', 98.300, 7.847], ['Nai Harn', 98.307, 7.780], ['Nai Thon', 98.278, 8.059],
  ['Cherngtalay', 98.324, 7.994], ['Surin', 98.281, 7.975], ['Laguna', 98.304, 8.011],
  ['Bang Jo', 98.345, 7.985],
];

const initialYaw = -.16;
const initialPitch = .91;
const sceneLength = 30;
const lighting = {sunrise: .14, daylight: .48, sunset: .86};

function sunAt(phase) {
  const azimuth = phase * Math.PI;
  const height = Math.sin(azimuth) * .90;
  const horizon = Math.sqrt(1 - height * height);
  return [Math.cos(azimuth) * horizon, height, -.42 * horizon];
}

function makePin(pins, name, lon, lat) {
  const link = document.createElement('a');
  const url = new URL('/', location.origin);
  url.searchParams.set('area', name);
  url.hash = 'explore';
  link.className = 'island-pin';
  link.href = url;
  link.dataset.area = name;
  link.setAttribute('aria-label', 'View properties in ' + name);
  const label = document.createElement('span');
  label.textContent = name;
  link.append(label);
  pins.append(link);

  const u = (lon - bounds.west) / (bounds.east - bounds.west);
  const v = (bounds.north - lat) / (bounds.north - bounds.south);
  return {link, u, v};
}

function placePins(pins, view) {
  const occupied = [];
  for (const pin of pins) {
    const [x, y] = project(view, pin.u, pin.v, pin.height);
    const box = {left: x - pin.width / 2, right: x + pin.width / 2, top: y - 25, bottom: y + 11};
    const offscreen = box.left < 4 || box.right > view.width - 4 ||
      box.top < 6 || box.bottom > view.height - 60;
    const collision = occupied.some(other =>
      box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
    pin.link.hidden = offscreen || collision;
    if (pin.link.hidden) continue;
    pin.link.style.transform = `translate(${x}px, ${y}px) translate(-50%, -70%)`;
    occupied.push(box);
  }
}

export async function mountPhuketMap(stage) {
  let canvas = stage.querySelector('canvas');
  const pins = document.querySelector('#island-pins');
  const light = document.querySelector('#island-light');
  const lightChoice = light.querySelector('select');
  const areaForm = document.querySelector('#island-area-form');
  const areaChoice = areaForm.elements.area;
  const status = document.querySelector('#island-map-status');
  const controls = stage.querySelector('.island-controls');
  const compass = stage.querySelector('.island-north');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  for (const area of locations.map(([name]) => name).sort((a, b) => a.localeCompare(b, 'en'))) {
    areaChoice.add(new Option(area, area));
  }
  areaForm.hidden = false;
  const terrain = await loadTerrain();
  const markers = locations.map(([name, lon, lat]) => makePin(pins, name, lon, lat));
  let yaw = initialYaw;
  let pitch = initialPitch;
  let zoom = 1;
  let is3D = true;
  let visible = false;
  let frame = 0;
  let lastFrame = 0;
  let elapsed = 2;
  let viewport;
  let draw;

  function useFlatMap() {
    is3D = false;
    yaw = 0;
    pitch = Math.PI / 2;
    zoom = 1;
    const replacement = canvas.cloneNode();
    replacement.removeAttribute('data-interactive');
    canvas.replaceWith(replacement);
    canvas = replacement;
    draw = makeFlatRenderer(canvas, terrain);
    for (const pin of markers) pin.height = 0;
    light.hidden = true;
    controls.hidden = true;
    status.textContent = '';
  }

  try {
    draw = makeTerrainRenderer(canvas, terrain.pixels);
    for (const pin of markers) pin.height = terrain.heightAt(pin.u, pin.v);
    controls.hidden = false;
    light.hidden = false;
    canvas.dataset.interactive = '';
    status.textContent = '';
  } catch {
    useFlatMap();
  }

  compass.hidden = false;
  const view = () => {
    const {width, height} = viewport;
    const scale = Math.min(width * 1.02, height * .83 / Math.sin(pitch)) * zoom;
    return {width, height, scale, cosYaw:Math.cos(yaw), sinYaw:Math.sin(yaw),
      cosPitch:Math.cos(pitch), sinPitch:Math.sin(pitch)};
  };

  function updateCamera() {
    if (!viewport?.width || !viewport.height) return;
    placePins(markers, view());
    compass.firstElementChild.style.transform = `rotate(${-yaw}rad)`;
    render(performance.now());
  }

  function resize() {
    const {clientWidth:width, clientHeight:height} = stage;
    if (!width || !height) return;
    viewport = {width, height};
    const density = Math.min(devicePixelRatio || 1, 1.5, 1330 / width);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    for (const marker of markers) {
      marker.link.hidden = false;
      marker.width = marker.link.getBoundingClientRect().width + 2;
    }
    updateCamera();
  }

  const isPlaying = () => is3D && visible && !document.hidden && !reducedMotion.matches &&
    lightChoice.value === 'auto';
  function render(now) {
    if (!viewport) return;
    const playing = isPlaying();
    if (playing && lastFrame) elapsed += Math.min((now - lastFrame) / 1000, .1);
    const wave = (elapsed % sceneLength) / sceneLength;
    const auto = reducedMotion.matches ? lighting.daylight :
      .13 + .74 * (.5 - .5 * Math.cos(wave * 2 * Math.PI));
    const phase = lighting[lightChoice.value] ?? auto;
    draw(view(), sunAt(phase), playing ? elapsed : 0);
    lastFrame = playing ? now : 0;
  }
  function animate(now) {
    frame = 0;
    if (!isPlaying()) return;
    if (now - lastFrame >= 32) render(now);
    frame = requestAnimationFrame(animate);
  }
  function updateAnimation() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    render(performance.now());
    if (isPlaying()) frame = requestAnimationFrame(animate);
  }

  const setZoom = value => { zoom = Math.max(1, Math.min(1.75, value)); };
  controls.addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.mapAction;
    if (action === 'rotate-left') yaw -= .36;
    if (action === 'rotate-right') yaw += .36;
    if (action === 'zoom-in') setZoom(zoom * 1.2);
    if (action === 'zoom-out') setZoom(zoom / 1.2);
    if (action === 'reset') { yaw = initialYaw; pitch = initialPitch; zoom = 1; }
    updateCamera();
  });

  let drag;
  canvas.addEventListener('pointerdown', event => {
    if (!is3D || !event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {x:event.clientX, y:event.clientY, yaw, pitch};
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || !event.isPrimary) return;
    yaw = drag.yaw + (event.clientX - drag.x) * .008;
    pitch = Math.max(.63, Math.min(1.35, drag.pitch + (event.clientY - drag.y) * .006));
    updateCamera();
  });
  canvas.addEventListener('lostpointercapture', () => { drag = undefined; });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    useFlatMap();
    resize();
    updateAnimation();
  }, {once:true});

  lightChoice.addEventListener('change', updateAnimation);
  reducedMotion.addEventListener('change', updateAnimation);
  document.addEventListener('visibilitychange', updateAnimation);
  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateAnimation();
  }).observe(stage);
  resize();
}
