import {bounds, loadTerrain, makeFlatRenderer, prepareTerrainRenderer, mapWidth, project} from './phuket-terrain.mjs?v=2';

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

// WGS84 longitude, latitude, then the nearby market to search.
// Named points use their feature locations. For larger places use the Festival
// building, the airport reference point (CAAT VTSP AD 2.2), and the road
// markers. Ao Chalong (GeoNames 1153764) and its pier are distinct targets.
const landmarks = [
  ['Central Phuket', 98.36776, 7.89194, 'Phuket Town'],
  ['Phuket International Airport', 98.3091667, 8.1125, 'Mai Khao'],
  ['Bangla Road', 98.296771, 7.893597, 'Patong'],
  ['Wat Chalong', 98.33710, 7.84625, 'Chalong'],
  ['Chalong Bay', 98.36659, 7.82139, 'Chalong'],
  ['Bang Pae Waterfall', 98.39041, 8.03823, 'Pa Klok'],
  ['Big Buddha', 98.31281, 7.82773, 'Chalong'],
  ['Boat Avenue', 98.30541, 7.99333, 'Cherngtalay'],
  ['Heroines Monument', 98.36392, 7.98099, 'Thalang'],
  ['Karon Viewpoint', 98.302149, 7.797321, 'Karon'],
  ['Promthep Cape', 98.30540, 7.76190, 'Rawai'], // upper viewing area
  ['Sarasin Bridge', 98.29803, 8.20194, 'Mai Khao'],
  ['Chalong Pier', 98.344563, 7.820840, 'Chalong'], // shore entrance
  ['Old Town · Thalang Rd', 98.389244, 7.884764, 'Phuket Town'],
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
  link.draggable = false;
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
  return {link, name, u, v, landmark: area !== name};
}

function placePins(pins, view, zoom, active, heightAt) {
  const occupied = [];
  const ordered = active ? [active, ...pins.filter(pin => pin !== active)] : pins;
  const shifts = zoom < 2 ? [0, -18, 18, -32, 32] : [0, -14, 14];
  for (const pin of ordered) {
    const link = pin.link;
    if (pin.landmark && zoom < 3) {
      link.hidden = true;
      continue;
    }
    const [x, y] = project(view, pin.u, pin.v, heightAt(pin.u, pin.v));
    if (x < 5 || x > view.width - 5 || y < 5 || y > view.height - 5) {
      link.hidden = true;
      continue;
    }
    const offset = x - view.width / 2;
    const ideal = Math.min(view.scale * .16, view.scale * .225 - Math.abs(offset));
    const gap = Math.max(12, ideal * Math.max(0, 2 - zoom) / zoom);
    const preferred = offset < 0 ? -1 : 1;
    let placed = false;
    candidates: for (const shift of shifts) {
      for (const side of [preferred, -preferred]) {
        const room = side < 0 ? x : view.width - x;
        const line = Math.min(Math.max(gap, Math.abs(shift)), room - pin.width - 6);
        if (line < 8 || Math.abs(shift) > line * 1.6) continue;
        const end = x + side * (pin.width + line);
        const left = Math.min(x, end);
        const box = {left:left - 4, right:Math.max(x, end) + 4,
          top:Math.min(y - 4, y + shift - 18), bottom:Math.max(y + 4, y + shift + 18)};
        if (box.top < 55 || box.bottom > view.height - 60 ||
            (view.width < 410 && box.right > view.width - 108 && box.bottom > view.height - 88)) continue;
        if (occupied.some(other => box.left < other.right && box.right > other.left &&
            box.top < other.bottom && box.bottom > other.top)) continue;
        const direction = side < 0 ? 'left' : 'right';
        if (link.dataset.side !== direction) link.dataset.side = direction;
        const style = link.style;
        style.setProperty('--leader', line + 'px');
        style.setProperty('--length', Math.hypot(line, shift) + 'px');
        style.setProperty('--angle', Math.atan2(shift * side, line) + 'rad');
        style.setProperty('--rise', -shift + 'px');
        style.transform = 'translate(' + left + 'px,' + (y + shift - 18) + 'px)';
        occupied.push(box);
        placed = true;
        break candidates;
      }
    }
    if (link.hidden === placed) link.hidden = !placed;
  }
}

// The cropped raster spans approximately 57 km from north to south.
// Orthographic projection preserves distances along the horizontal axis.
function scaleBar(scale) {
  const pxPerKm = scale / 57;
  const km = [20, 10, 5, 2, 1, .5, .2, .1].find(d => d * pxPerKm <= 84) ?? .05;
  return {width: km * pxPerKm, text: km < 1 ? km * 1000 + ' m' : km + ' km'};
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
  // An already-open page can lazy-load this module after a deployment.
  const expand = stage.querySelector('.island-expand') ?? document.createElement('button');
  const dialog = document.querySelector('.island-full') ?? document.createElement('dialog');
  const scaleLabel = stage.querySelector('.island-scale') ?? document.createElement('span');
  const tilt = controls.querySelector('[data-map-action="tilt"]') ?? document.createElement('button');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  for (const area of locations.map(([name]) => name).sort((a, b) => a.localeCompare(b, 'en'))) {
    areaChoice.add(new Option(area, area));
  }
  areaForm.hidden = false;
  let finishRenderer;
  try {
    finishRenderer = prepareTerrainRenderer(canvas);
  } catch {
    // A device without WebGL uses the existing flat map.
  }
  const terrain = await loadTerrain(await images);
  const landmarkPins = landmarks.map(point => makePin(pins, ...point));
  const markers = [...locations.map(point => makePin(pins, ...point)), ...landmarkPins];
  const landmarkChoice = document.querySelector('#island-landmark');
  for (const [name] of landmarks) landmarkChoice.add(new Option(name, name));
  landmarkChoice.hidden = false;
  let active = null;
  let flight = 0;
  function stopFlight() {
    if (flight) cancelAnimationFrame(flight);
    flight = 0;
  }
  function highlight(pin) {
    active?.link.removeAttribute('data-focus');
    active = pin;
    active?.link.setAttribute('data-focus', '');
  }
  function visit(pin) {
    if (!pin || !viewport) return;
    stopFlight();
    highlight(pin);
    areaChoice.value = pin.link.dataset.area;
    if (pins.hidden) {
      pins.hidden = false;
      labels.setAttribute('aria-pressed', 'true');
      resize();
    }
    const from = {x:centerX, z:centerZ, zoom};
    const start = performance.now();
    const target = pin.landmark ? 6 : 4;
    // Tilt displaces elevated landmarks towards the top of the screen.
    // Project the actual mesh point and undo its screen offset on the ground.
    const destination = view(target);
    destination.centerX = (pin.u - .5) * mapWidth;
    destination.centerZ = pin.v - .5;
    const elevation = heightsFor(destination)(pin.u, pin.v);
    const offset = groundOffset(destination, ...project(destination, pin.u, pin.v, elevation));
    destination.centerX += offset.x;
    destination.centerZ += offset.z;
    function move(now) {
      const t = reducedMotion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 460));
      const ease = t * t * (3 - 2 * t);
      centerX = from.x + (destination.centerX - from.x) * ease;
      centerZ = from.z + (destination.centerZ - from.z) * ease;
      zoom = from.zoom + (target - from.zoom) * ease;
      updateCamera();
      flight = t < 1 ? requestAnimationFrame(move) : 0;
    }
    if (reducedMotion.matches) move(start);
    else flight = requestAnimationFrame(move);
  }
  areaChoice.addEventListener('change', () => {
    if (areaChoice.value) visit(markers.find(pin => !pin.landmark && pin.name === areaChoice.value));
    else reset();
  });
  landmarkChoice.addEventListener('change', () => {
    visit(landmarkPins[landmarkChoice.selectedIndex - 1]);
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
    compass.disabled = true;
    const replacement = canvas.cloneNode();
    replacement.removeAttribute('data-interactive');
    canvas.replaceWith(replacement);
    canvas = replacement;
    draw = makeFlatRenderer(canvas, terrain);
    light.hidden = true;
    status.textContent = '';
  }

  try {
    draw = finishRenderer(terrain);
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
  scaleLabel.hidden = false;
  expand.hidden = typeof dialog?.showModal !== 'function';
  const spacer = document.createElement('div');
  spacer.setAttribute('aria-hidden', 'true');
  function restoreStage() {
    if (stage.parentNode !== dialog) return;
    spacer.replaceWith(stage);
    expand.title = 'Full screen';
    expand.setAttribute('aria-label', expand.title);
    resize();
  }
  function collapse() {
    if (!dialog.open) return;
    dialog.close();
    restoreStage();
  }
  expand.addEventListener('click', () => {
    if (dialog.open) {
      collapse();
      expand.focus({preventScroll:true});
      return;
    }
    spacer.style.height = stage.clientHeight + 'px';
    stage.before(spacer);
    dialog.append(stage);
    expand.title = 'Exit full screen';
    expand.setAttribute('aria-label', expand.title);
    dialog.showModal();
    expand.focus({preventScroll:true});
    resize();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open && stage.parentNode === dialog) {
      restoreStage();
      expand.focus({preventScroll:true});
    }
  });
  window.addEventListener('popstate', collapse);
  function heightsFor(camera) {
    if (!is3D) return () => 0;
    return terrain.pinHeights?.(camera) ?? terrain.heightAt;
  }
  const view = (level = zoom) => {
    const {width, height} = viewport;
    // Fit the rotated island on portrait phones, including east/west views.
    const across = .46 * Math.abs(Math.cos(yaw)) + .91 * Math.abs(Math.sin(yaw));
    const fit = Math.min(1.65, .94 / across);
    const scale = Math.min(width * fit, height * .83 / Math.sin(pitch)) * level;
    return {width, height, scale, centerX, centerZ, cosYaw:Math.cos(yaw), sinYaw:Math.sin(yaw),
      cosPitch:Math.cos(pitch), sinPitch:Math.sin(pitch)};
  };

  function updateCamera() {
    if (!viewport?.width || !viewport.height) return;
    const camera = view();
    if (zoom === 1 && !flight && active) highlight(null);
    if (!pins.hidden) placePins(markers, camera, zoom, active, heightsFor(camera));
    const north = Math.atan2(camera.sinYaw, camera.cosYaw * camera.sinPitch);
    compass.firstElementChild.style.transform = 'rotate(' + north + 'rad)';
    const bar = scaleBar(camera.scale);
    scaleLabel.style.width = bar.width + 'px';
    if (scaleLabel.textContent !== bar.text) scaleLabel.textContent = bar.text;
    const mode = pitch === Math.PI / 2 ? '3D' : '2D';
    if (tilt.textContent !== mode) {
      tilt.textContent = mode;
      tilt.title = mode === '2D' ? 'Switch to overhead view' : 'Switch to 3D view';
      tilt.setAttribute('aria-label', tilt.title);
    }
    const level = Number(zoom.toFixed(1)) + '×';
    if (zoomLevel.textContent !== level) zoomLevel.textContent = level;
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
    stopFlight();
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

  function resize(force = false) {
    const {clientWidth:width, clientHeight:height} = stage;
    if (!width || !height) return;
    const density = Math.min(devicePixelRatio || 1, 2, 1800 / width, Math.sqrt(1800000 / (width * height)));
    const w = Math.round(width * density), h = Math.round(height * density);
    if (!force && viewport?.width === width && viewport.height === height && canvas.width === w && canvas.height === h) return;
    viewport = {width, height};
    stage.toggleAttribute('data-narrow', width < 410);
    stage.style.setProperty('--pin-limit', Math.max(68, width / 2 - 20) + 'px');
    stage.toggleAttribute('data-compact', width < 308);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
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
    if (!flight && !cameraFrame && now - lastFrame >= 32) render(now);
    frame = requestAnimationFrame(animate);
  }
  function updateAnimation() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    render(performance.now());
    if (isPlaying()) frame = requestAnimationFrame(animate);
  }

  function reset() {
    stopFlight();
    highlight(null);
    areaChoice.selectedIndex = 0;
    yaw = is3D ? initialYaw : 0;
    pitch = is3D ? initialPitch : Math.PI / 2;
    zoom = 1;
    centerX = centerZ = 0;
    requestCameraUpdate();
  }
  function action(name) {
    if (!viewport) return;
    stopFlight();
    if (name === 'rotate-left' && is3D) yaw -= .36;
    if (name === 'rotate-right' && is3D) yaw += .36;
    if (name === 'tilt' && is3D) pitch = pitch === Math.PI / 2 ? initialPitch : Math.PI / 2;
    if (name === 'zoom-in') zoomAt(zoomStep);
    if (name === 'zoom-out') zoomAt(1 / zoomStep);
    if (name === 'reset') reset();
    if (name === 'north') yaw = 0;
    requestCameraUpdate();
  }
  compass.addEventListener('click', () => action('north'));
  controls.addEventListener('click', event => action(event.target.closest('button')?.dataset.mapAction));
  stage.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey || !viewport) return;
    const shortcut = {'+':'zoom-in', '=':'zoom-in', '-':'zoom-out', '0':'reset', n:'north', t:'tilt'};
    const arrow = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[event.key];
    if (arrow && zoom > 1) {
      const x = viewport.width / 2, y = viewport.height / 2;
      reposition(zoom, groundAt(x + arrow[0] * 55, y + arrow[1] * 55), x, y);
    } else if (arrow && arrow[0] && is3D) {
      action(arrow[0] < 0 ? 'rotate-left' : 'rotate-right');
    } else if (Object.hasOwn(shortcut, event.key)) action(shortcut[event.key]);
    else return;
    event.preventDefault();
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
      angle:Math.atan2(second.y - first.y, second.x - first.x),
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
    stopFlight();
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
      if (is3D && gesture.distance > 12 && point.distance > 12) {
        const angle = point.angle - gesture.angle;
        yaw = gesture.yaw + Math.atan2(Math.sin(angle), Math.cos(angle));
      }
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
      if (gesture.pitch !== Math.PI / 2) {
        pitch = Math.max(.63, Math.min(1.35, gesture.pitch + dy * .006));
      }
      requestCameraUpdate();
    }
  });

  function finishPointer(event) {
    if (pointers.delete(event.pointerId)) beginGesture();
  }

  stage.addEventListener('pointerup', finishPointer);
  stage.addEventListener('pointercancel', finishPointer);
  stage.addEventListener('lostpointercapture', event => {
    if (event.target === stage) finishPointer(event);
  });
  window.addEventListener('blur', () => {
    pointers.clear();
    gesture = null;
  });
  stage.addEventListener('pointerleave', event => {
    if (!stage.hasPointerCapture(event.pointerId)) finishPointer(event);
  });
  stage.addEventListener('click', event => {
    if (suppressPinClick && event.detail && event.target.closest('.island-pin')) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.target.closest('.island-pin') && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      collapse();
    }
  });
  stage.addEventListener('wheel', event => {
    if ((!event.ctrlKey && !dialog.open) || !viewport) return;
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
    resize(true);
    updateAnimation();
  }, {once:true});

  lightChoice.addEventListener('change', updateAnimation);
  reducedMotion.addEventListener('change', updateAnimation);
  document.addEventListener('visibilitychange', updateAnimation);
  if (document.fonts?.status === 'loading') document.fonts.ready.then(() => resize(true));
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => resize()).observe(stage);
  else window.addEventListener('resize', () => resize());
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateAnimation();
  }).observe(stage);
  resize();
}
