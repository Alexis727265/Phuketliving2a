const loads = new WeakMap();
function load(photo, priority = 'low') {
  if (priority === 'high') photo.fetchPriority = priority;
  if (loads.has(photo)) return loads.get(photo);
  if (photo.dataset.photo) {
    photo.fetchPriority = priority;
    photo.src = photo.dataset.photo;
  }
  // The original cover can still be waiting for the grid's lazy loader.
  if (!photo.hasAttribute('src')) return Promise.resolve(false);
  const ready = photo.decode().then(() => true, () => {
    loads.delete(photo);
    return false;
  });
  loads.set(photo, ready);
  return ready;
}

function canPrefetch() {
  const connection = navigator.connection;
  return !connection?.saveData && !/2g$/.test(connection?.effectiveType);
}

// Warm one photo for touch users who pause on a visible preview. Don't compete
// with the cover, download whole galleries, or keep observing replaced results.
const timers = new WeakMap();
let visibleCards;
const coverWarmers=new WeakMap();
function watchCover(box, cover, warm) {
  if (!canPrefetch() || !matchMedia('(any-pointer: coarse)').matches || !window.IntersectionObserver) return;
  const watch = () => {
    if (!box.isConnected) return;
    coverWarmers.set(box,warm);
    visibleCards ??= new IntersectionObserver(entries => {
      for (const {target, intersectionRatio} of entries) {
        clearTimeout(timers.get(target));
        if (intersectionRatio < .45) continue;
        timers.set(target, setTimeout(() => {
          visibleCards.unobserve(target);
          if (target.isConnected && !document.hidden && canPrefetch()) coverWarmers.get(target)?.();
          coverWarmers.delete(target);
        }, 150));
      }
    }, {threshold:.45});
    visibleCards.observe(box);
  };
  if (cover.naturalWidth) watch();
  else cover.addEventListener('load', watch, {once:true});
}

export function stopPreviews(root) {
  for (const box of root.querySelectorAll('.card-photos')) {
    clearTimeout(timers.get(box));
    visibleCards?.unobserve(box);
    coverWarmers.delete(box);
  }
}

export function swipeStep(dx, dy, width) {
  if (Math.abs(dx) <= Math.abs(dy) || Math.abs(dx) < Math.min(30, width * .16)) return 0;
  return dx < 0 ? 1 : -1;
}

function enable(box) {
  const link = box.querySelector('.card-media');
  const entries = JSON.parse(box.dataset.galleryPhotos);
  const cover = link.querySelector('img');
  const nodes = new Map([[0,cover]]);
  const count = box.querySelector('.photo-position');
  const wrap = index => (index + entries.length) % entries.length;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let current = 0, wanted = 0, request = 0, gesture, suppressClick = false;
  const position = () => `${current+1} / ${entries.length}`;
  function photo(index){
    if(nodes.has(index))return nodes.get(index);
    const img=document.createElement('img');
    img.hidden=true;
    img.dataset.photo=entries[index][0];
    img.alt=entries[index][1];
    img.width=640;img.height=450;
    img.decoding='async';img.draggable=false;
    link.insertBefore(img,link.querySelector('.card-tag'));
    nodes.set(index,img);
    return img;
  }
  // Hold only the visible photo, its two neighbors and a pending swipe.
  // Discard old DOM nodes/decoded bitmaps instead of caching an entire tour.
  function prune(extra=[]){
    const keep=new Set([current,wanted,wrap(current-1),wrap(current+1),...extra]);
    for(const [index,img] of nodes){
      if(keep.has(index))continue;
      for(const animation of img.getAnimations())animation.cancel();
      img.removeAttribute('src');
      img.remove();
      nodes.delete(index);
    }
  }
  const warm = step => {
    if (canPrefetch()) load(photo(wrap(current+step)));
    prune();
  };
  watchCover(box,cover,()=>warm(1));
  box.querySelector('.photo-controls').hidden = false;
  box.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') warm(1); });
  box.addEventListener('focusin', () => warm(1));

  function reset() {
    for (const [index,photo] of nodes) {
      if (photo.hidden) continue;
      for (const animation of photo.getAnimations()) animation.cancel();
      photo.style.translate = '';
      photo.hidden = index !== current;
    }
  }

  function show(index, step, offset) {
    const old = photo(current), next = photo(index);
    reset();
    current = index;
    count.textContent = position();
    if (old === next) return;
    next.hidden = false;
    if (reduced.matches) old.hidden = true;
    else {
      const distance = step * link.clientWidth;
      const slide = (photo, from, to) => photo.animate(
        [{translate:`${from}px`}, {translate:`${to}px`}],
        {duration:155, easing:'cubic-bezier(.2,.75,.3,1)'});
      slide(next, distance+offset, 0);
      slide(old, offset, -distance).onfinish = () => { if (old !== photo(current)) old.hidden = true; prune(); };
    }
  }

  // Advance from the requested index, even if a previous image is still in
  // flight. A late response must never reset a more recent swipe.
  async function move(step, offset = 0) {
    const ticket = ++request;
    wanted = wrap(wanted+step);
    const next = photo(wanted);
    prune();
    if (!next.naturalWidth) {
      reset();
      offset = 0;
      box.setAttribute('aria-busy', 'true');
    }
    const ok = await load(next, 'high');
    if (ticket !== request || !box.isConnected) return;
    box.removeAttribute('aria-busy');
    if (!ok) {
      reset();
      count.textContent = 'Photo unavailable';
      return;
    }
    show(wanted, step, offset);
    warm(step);
  }

  box.addEventListener('click', event => {
    const button = event.target.closest('[data-step]');
    if (button) move(Number(button.dataset.step));
  });
  box.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(event.key === 'ArrowRight' ? 1 : -1);
  });
  link.draggable = false;
  box.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    gesture = {id:event.pointerId, x:event.clientX, y:event.clientY, width:link.clientWidth, offset:0};
    // A drag can start over an arrow on the narrow list layout. Preserve
    // its button semantics for a tap and capture the rest of a swipe.
    (event.target.closest('button') || link).setPointerCapture(event.pointerId);
  });
  box.addEventListener('pointermove', event => {
    if (event.pointerId !== gesture?.id) return;
    const dx = event.clientX-gesture.x, dy = event.clientY-gesture.y;
    if (!gesture.dragging) {
      if (Math.max(Math.abs(dx),Math.abs(dy)) < 7) return;
      suppressClick = true;
      if (Math.abs(dx) <= Math.abs(dy)) { gesture = null; return; }
      gesture.dragging = true;
      reset();
    }
    const step = dx < 0 ? 1 : -1;
    const neighbor = photo(wrap(current+step));
    if (gesture.neighbor !== neighbor) {
      reset();
      gesture.offset = 0;
      gesture.neighbor = neighbor;
      load(neighbor, 'high');
    }
    if (reduced.matches || !neighbor.naturalWidth || !neighbor.complete || current !== wanted) return;
    const offset = gesture.offset = Math.max(-gesture.width, Math.min(dx, gesture.width));
    neighbor.hidden = false;
    neighbor.style.translate = `${offset + step*gesture.width}px`;
    photo(current).style.translate = `${offset}px`;
  });
  box.addEventListener('pointerup', event => {
    if (event.pointerId !== gesture?.id) return;
    const {x,y,width,offset,dragging} = gesture;
    gesture = null;
    const step = swipeStep(event.clientX-x, event.clientY-y, width);
    if (step) {
      suppressClick = true;
      move(step, offset);
    } else if (dragging) reset();
  });
  box.addEventListener('lostpointercapture', event => {
    if (event.pointerId !== gesture?.id) return;
    gesture = null;
    reset();
  });
  // Intercept the synthetic click before it reaches the site's listing router.
  // A fresh pointerdown or a keyboard activation still follows the real link.
  box.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
  }, {capture:true});
}

export function enablePreviews(root) {
  for (const controls of root.querySelectorAll('.card-photos .photo-controls[hidden]')) {
    enable(controls.parentElement);
  }
}

// Rental guides are server-rendered and don't load the homepage app.
if (typeof document !== 'undefined' && document.getElementById('rental-listings')) enablePreviews(document);
