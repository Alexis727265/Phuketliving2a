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

// Longitude, latitude and the catalogue area used when opening the pin.
const landmarks = [
  ['Central Phuket', 98.36776, 7.89194, 'Phuket Town'],
  ['Phuket International Airport', 98.3091667, 8.1125, 'Mai Khao'],
  ['Bangla Road', 98.296771, 7.893597, 'Patong'],
  ['Wat Chalong', 98.3371, 7.8463, 'Chalong'],
  ['Chalong Bay', 98.36659, 7.82139, 'Chalong'],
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

function makePin(pins, name, lon, lat, area = name) {
  const link = document.createElement('a');
  const url = new URL('/', location.origin);
  url.searchParams.set('area', area);
  url.hash = 'explore';
  link.className = 'island-pin';
  link.href = url;
  link.dataset.area = area;
  if (area !== name) link.classList.add('landmark-pin');
  link.setAttribute('aria-label', area === name ? 'View properties in ' + area : name + ' — view properties in ' + area);
  const label = document.createElement('span');
  label.textContent = name === 'Phuket International Airport' ? 'HKT Airport' : name;
  link.title = name;
  link.append(label);
  pins.append(link);

  const u = (lon - bounds.west) / (bounds.east - bounds.west);
  const v = (bounds.north - lat) / (bounds.north - bounds.south);
  return {link, u, v, landmark: area !== name};
}

function placePins(pins, view, zoom) {
  const occupied = [];
  for (const pin of pins) {
    if (pin.landmark && zoom < 3) {
      pin.link.hidden = true;
      continue;
    }
    const [x, y] = project(view, pin.u, pin.v, pin.height);
    const offset = x - view.width / 2;
    // Set the names out over the sea in the overview. At higher zoom,
    // bring them back in beside their dots so they stay on the map.
    const ideal = Math.min(view.scale * .16, view.scale * .225 - Math.abs(offset));
    const gap = Math.max(12, ideal * Math.max(0, 2 - zoom) / zoom);
    const preferred = offset < 0 ? -1 : 1;
    let placed = false;
    for (const side of [preferred, -preferred]) {
      const room = side < 0 ? x : view.width - x;
      const line = Math.min(gap, room - pin.width - 5);
      if (line < 8) continue;
      const end = x + side * (pin.width + line);
      const box = {left: Math.min(x, end) - 4, right: Math.max(x, end) + 4, top: y - 18, bottom: y + 18};
      if (box.left < 0 || box.right > view.width || box.top < 54 || box.bottom > view.height - 60) continue;
      if (occupied.some(other => box.left < other.right && box.right > other.left &&
          box.top < other.bottom && box.bottom > other.top)) continue;
      pin.link.dataset.side = side < 0 ? 'left' : 'right';
      pin.link.style.setProperty('--leader', line + 'px');
      pin.link.style.transform = `translate(${Math.min(x, end)}px, ${y - 18}px)`;
      occupied.push(box);
      placed = true;
      break;
    }
    pin.link.hidden = !placed;
  }
}

export async function mountPhuketMap(stage, images) {
  let canvas = stage.querySelector('canvas');
  const pins = document.querySelector('#island-pins');
  const light = document.querySelector('#island-light');
  const lightChoice = light.querySelector('select');
  const areaForm = document.querySelector('#island-area-form');
  const areaChoice = areaForm.elements.area;
  const status = document.querySelector('#island-map-status');
  const controls = stage.querySelector('.island-controls');
  const labels = stage.querySelector('.island-label-toggle');
  const compass = stage.querySelector('.island-north');
  const zoomLevel = stage.querySelector('#island-zoom-level');
  const zoomOut = controls.querySelector('[data-map-action="zoom-out"]');
  const zoomIn = controls.querySelector('[data-map-action="zoom-in"]');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  for (const area of locations.map(([name]) => name).sort((a, b) => a.localeCompare(b, 'en'))) {
    areaChoice.add(new Option(area, area));
  }
  areaForm.hidden = false;
  const terrain = await loadTerrain(images);
  const landmarkPins = landmarks.map(point => makePin(pins, ...point));
  const markers = [...locations.map(point => makePin(pins, ...point)), ...landmarkPins];
  const landmarkChoice = document.querySelector('#island-landmark');
  for (const [name] of landmarks) landmarkChoice.add(new Option(name, name));
  landmarkChoice.hidden = false;
  landmarkChoice.addEventListener('change', () => {
    const pin = landmarkPins[landmarkChoice.selectedIndex - 1];
    if (!pin) return;
    zoom = 6;
    centerX = (pin.u - .5) * mapWidth;
    centerZ = pin.v - .5;
    markers.splice(markers.indexOf(pin), 1);
    markers.unshift(pin);
    pins.hidden = false;
    labels.setAttribute('aria-pressed', 'true');
    resize();
    landmarkChoice.selectedIndex = 0;
  });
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
    draw = makeTerrainRenderer(canvas, terrain);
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
  labels.hidden = false;
  labels.addEventListener('click', () => {
    const show = labels.getAttribute('aria-pressed') !== 'true';
    labels.setAttribute('aria-pressed', String(show));
    pins.hidden = !show;
    if (show) resize();
  });
  document.querySelector('#island-touch-help').hidden = false;
  compass.hidden = false;
  const view = () => {
    const {width, height} = viewport;
    const scale = Math.min(width * 1.17, height * .83 / Math.sin(pitch)) * zoom;
    return {width, height, scale, centerX, centerZ, cosYaw:Math.cos(yaw), sinYaw:Math.sin(yaw),
      cosPitch:Math.cos(pitch), sinPitch:Math.sin(pitch)};
  };

  function updateCamera() {
    if (!viewport?.width || !viewport.height) return;
    if (!pins.hidden) placePins(markers, view(), zoom);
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
    const density = Math.min(devicePixelRatio || 1, 2, 1800 / width, Math.sqrt(1800000 / (width * height)));
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    if (!pins.hidden) {
      for (const marker of markers) marker.link.hidden = false;
      for (const marker of markers) marker.width = marker.link.firstElementChild.getBoundingClientRect().width;
    }
    updateCamera();
  }

  const isPlaying = () => is3D && visible && !document.hidden && !reducedMotion.matches;
  function render(now) {
    if (!viewport) return;
    const playing = isPlaying();
    if (playing && lastFrame) elapsed += Math.min((now - lastFrame) / 1000, .1);
    const wave = (elapsed % sceneLength) / sceneLength;
    const auto = reducedMotion.matches ? lighting.daylight :
      .13 + .74 * (.5 - .5 * Math.cos(wave * 2 * Math.PI));
    const phase = lighting[lightChoice.value] ?? auto;
    draw(view(), sunAt(phase), elapsed);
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
        event.target.closest('button, .island-controls')) return;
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
