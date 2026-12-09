import {bounds, loadTerrain, makeFlatRenderer, makeTerrainRenderer, mapWidth, project} from './phuket-terrain.mjs';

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
const maxZoom = 12;
const zoomStep = 1.4;

function groundOffset(view, x, y) {
  const horizontal = (x - view.width / 2) / view.scale;
  const vertical = (y - view.height / 2) / (view.scale * view.sinPitch);
  return {
    x:view.cosYaw * horizontal + view.sinYaw * vertical,
    z:view.cosYaw * vertical - view.sinYaw * horizontal,
  };
}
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
  const zoomLevel = stage.querySelector('#island-zoom-level');
  const zoomOut = controls.querySelector('[data-map-action="zoom-out"]');
  const zoomIn = controls.querySelector('[data-map-action="zoom-in"]');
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
  let centerX = 0;
  let centerZ = 0;
  let cameraFrame = 0;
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
    stage.dataset.flat = '';
    const replacement = canvas.cloneNode();
    replacement.removeAttribute('data-interactive');
    canvas.replaceWith(replacement);
    canvas = replacement;
    draw = makeFlatRenderer(canvas, terrain);
    for (const pin of markers) pin.height = 0;
    light.hidden = true;
    status.textContent = '';
  }

  try {
    draw = makeTerrainRenderer(canvas, terrain.pixels);
    for (const pin of markers) pin.height = terrain.heightAt(pin.u, pin.v);
    light.hidden = false;
    canvas.dataset.interactive = '';
    status.textContent = '';
  } catch {
    useFlatMap();
  }

  stage.dataset.ready = '';
  controls.hidden = false;
  zoomLevel.hidden = false;
  document.querySelector('#island-touch-help').hidden = false;
  compass.hidden = false;
  const view = () => {
    const {width, height} = viewport;
    const scale = Math.min(width * 1.02, height * .83 / Math.sin(pitch)) * zoom;
    return {width, height, scale, centerX, centerZ, cosYaw:Math.cos(yaw), sinYaw:Math.sin(yaw),
      cosPitch:Math.cos(pitch), sinPitch:Math.sin(pitch)};
  };

  function updateCamera() {
    if (!viewport?.width || !viewport.height) return;
    placePins(markers, view());
    compass.firstElementChild.style.transform = `rotate(${-yaw}rad)`;
    zoomLevel.textContent = `${Number(zoom.toFixed(1))}×`;
    zoomOut.disabled = zoom === 1;
    zoomIn.disabled = zoom === maxZoom;
    stage.toggleAttribute('data-zoomed', zoom > 1);
    render(performance.now());
  }

  function requestCameraUpdate() {
    if (cameraFrame) return;
    cameraFrame = requestAnimationFrame(() => {
      cameraFrame = 0;
      updateCamera();
    });
  }

  function groundAt(x, y) {
    const offset = groundOffset(view(), x, y);
    return {x:centerX + offset.x, z:centerZ + offset.z};
  }

  function reposition(zoomFactor, ground, x, y) {
    zoom = Math.min(maxZoom, Math.max(1, zoomFactor));
    const offset = groundOffset(view(), x, y);
    // Keep the island and its surroundings within reach at every zoom level.
    const range = Math.min(1, (zoom - 1) * 1.4);
    const xLimit = mapWidth * .46 * range;
    const zLimit = .49 * range;
    centerX = Math.min(xLimit, Math.max(-xLimit, ground.x - offset.x));
    centerZ = Math.min(zLimit, Math.max(-zLimit, ground.z - offset.z));
    requestCameraUpdate();
  }

  function zoomAt(factor, x = viewport.width / 2, y = viewport.height / 2) {
    reposition(zoom * factor, groundAt(x, y), x, y);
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

  controls.addEventListener('click', event => {
    if (!viewport) return;
    const action = event.target.closest('button')?.dataset.mapAction;
    if (action === 'rotate-left') yaw -= .36;
    if (action === 'rotate-right') yaw += .36;
    if (action === 'zoom-in') zoomAt(zoomStep);
    if (action === 'zoom-out') zoomAt(1 / zoomStep);
    if (action === 'reset') {
      yaw = is3D ? initialYaw : 0;
      pitch = is3D ? initialPitch : Math.PI / 2;
      zoom = 1;
      centerX = 0;
      centerZ = 0;
    }
    requestCameraUpdate();
  });

  const pointers = new Map();
  let gesture;
  let suppressPinClick = false;

  function localPoint(event) {
    const {left, top} = stage.getBoundingClientRect();
    return {x:event.clientX - left, y:event.clientY - top};
  }

  function gestureCenter() {
    const [first, second] = pointers.values();
    if (!second) return {...first, distance:0};
    return {x:(first.x + second.x) / 2, y:(first.y + second.y) / 2,
      distance:Math.hypot(first.x - second.x, first.y - second.y)};
  }

  function beginGesture() {
    if (!pointers.size) {
      gesture = null;
      return;
    }
    const point = gestureCenter();
    gesture = {...point, zoom, yaw, pitch, ground:groundAt(point.x, point.y)};
  }

  stage.addEventListener('pointerdown', event => {
    if (!viewport || event.button !== 0 || pointers.size >= 2 ||
        event.target.closest('.island-controls')) return;
    if (!pointers.size) suppressPinClick = false;
    pointers.set(event.pointerId, localPoint(event));
    beginGesture();
    if (pointers.size === 2) {
      suppressPinClick = true;
      for (const id of pointers.keys()) stage.setPointerCapture(id);
    }
  });

  stage.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, localPoint(event));
    const point = gestureCenter();
    if (pointers.size === 2) {
      reposition(gesture.zoom * point.distance / Math.max(1, gesture.distance),
        gesture.ground, point.x, point.y);
      return;
    }

    const dx = point.x - gesture.x;
    const dy = point.y - gesture.y;
    if (!gesture.moving && Math.hypot(dx, dy) < 5) return;
    gesture.moving = true;
    suppressPinClick = true;
    if (!stage.hasPointerCapture(event.pointerId)) stage.setPointerCapture(event.pointerId);

    if (gesture.zoom > 1) {
      reposition(gesture.zoom, gesture.ground, point.x, point.y);
    } else if (is3D) {
      yaw = gesture.yaw + dx * .008;
      pitch = Math.max(.63, Math.min(1.35, gesture.pitch + dy * .006));
      requestCameraUpdate();
    }
  });

  function finishPointer(event) {
    if (pointers.delete(event.pointerId)) beginGesture();
  }

  stage.addEventListener('pointerup', finishPointer);
  stage.addEventListener('pointercancel', finishPointer);
  stage.addEventListener('pointerleave', event => {
    if (!stage.hasPointerCapture(event.pointerId)) finishPointer(event);
  });
  stage.addEventListener('click', event => {
    if (suppressPinClick && event.detail && event.target.closest('.island-pin')) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  stage.addEventListener('wheel', event => {
    if (!event.ctrlKey || !viewport) return;
    event.preventDefault();
    const {x, y} = localPoint(event);
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
    zoomAt(Math.exp(-pixels * .004), x, y);
  }, {passive:false});
  stage.addEventListener('dblclick', event => {
    if (!viewport || event.target.closest('a, button')) return;
    const {x, y} = localPoint(event);
    zoomAt(zoomStep, x, y);
  });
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
