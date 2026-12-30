import {enablePreviews, stopPreviews, swipeStep} from './photo-preview.mjs';
import {roomFacts} from './cloudflare/listing.mjs';
import {discoveryPhoto,discoveryAreas,heroPhotoCredit,photoCredits} from './discovery.mjs';
import {config} from './config.mjs';
import {areaGroups, areaOptionKey, canonicalArea, isCatalogueArea} from './areas.mjs';
import {createApi,webImage} from './cloudflare/client.mjs';
import {listingVideoUrl} from './video.mjs';
import {watchListingViews} from './listing-views.mjs';
import {$,$$,esc,cleanTitle,photoAlt,price,period,ref,link,whatsapp,toast,share,copy,favorites,favoriteButton,syncFavorites,card,observe,readFavorites} from './ui.mjs';
const api=createApi();let cache=new Map(),facets=[],page=1,requestId=0,abort,searchTimer,savedOnly=false,viewList=false,currentProperty=null;
const filterForm=$('#filters');const searchKeys=['q','offer','type','min','max','beds','baths','size','land','guests','term','period','now'];
function formParams(){const data=new FormData(filterForm);return {...Object.fromEntries(data),areas:data.getAll('area'),features:data.getAll('feature'),sort:$('#sort').value,page,...(savedOnly?{ids:[...favorites]}:{})};}
function filterSnapshot(url = new URL(location.href)) {
  for (const key of [...searchKeys, 'area', 'feature', 'sort', 'page', 'saved']) {
    url.searchParams.delete(key);
  }
  const params = formParams();
  for (const key of searchKeys) {
    if (key !== 'q' && params[key]) url.searchParams.set(key, params[key]);
  }
  for (const area of params.areas) url.searchParams.append('area', area);
  for (const feature of params.features) url.searchParams.append('feature', feature);
  if (params.sort !== 'newest') url.searchParams.set('sort', params.sort);
  if (page > 1) url.searchParams.set('page', page);
  if (savedOnly) url.searchParams.set('saved', '1');
  return {url, state:{searchText:params.q}};
}
function persistFilters() {
  const {url, state} = filterSnapshot();
  history.replaceState(state, '', url);
}
function selectAreas(names) {
  // Keep shared area links specific even if the last matching home was removed.
  const list = $('#location-filters');
  const choices = new Set($$('input[name=area]',list).map(input=>areaOptionKey(input.value)));
  for (const name of names.slice(0,150)) {
    const area = canonicalArea(name.trim());
    if (!area || area.length > 100 || choices.has(areaOptionKey(area))) continue;
    list.insertAdjacentHTML('beforeend', `<label class="check"><input name="area" type="checkbox" value="${esc(area)}">${esc(area)}</label>`);
    choices.add(areaOptionKey(area));
  }
  const selected = new Set(names.map(areaOptionKey));
  $$('input[name=area]', filterForm).forEach(input => {
    input.checked = selected.has(areaOptionKey(input.value));
  });
  syncAreaPicker();
}
function restoreDynamicFilters(params) {
  filterForm.elements.type.value = params.get('type') ?? '';
  const features = params.getAll('feature');
  $$('input[name=feature]', filterForm).forEach(input => {
    input.checked = features.includes(input.value);
  });
}
function restoreFilters() {
  areaQuery.value = '';
  const params = new URL(location.href).searchParams;
  for (const key of searchKeys) {
    if (key === 'type') continue;
    const input = filterForm.elements[key];
    if (input.type === 'checkbox') input.checked = params.has(key);
    else input.value = params.get(key) ?? (key === 'q' ? history.state?.searchText ?? '' : '');
  }
  selectAreas(params.getAll('area'));
  restoreDynamicFilters(params);
  const sort = $('#sort');
  const value = params.get('sort');
  sort.value = [...sort.options].some(option => option.value === value) ? value : 'newest';
  page = Math.max(1, Math.min(100000, Number.parseInt(params.get('page'),10) || 1));
  savedOnly = params.get('saved') === '1';
}
function syncBudget() {
  const max = filterForm.elements.max.value;
  const min = filterForm.elements.min.value;
  const invalid = min !== '' && max !== '' && Number(min) > Number(max);
  const message = invalid ? 'Maximum price must be at least the minimum price.' : '';
  filterForm.elements.max.setCustomValidity(message);
  $('#budget-error').textContent = message;
  $('#budget-error').hidden = !invalid;
  const slider = $('#budget-slider');
  slider.value = max === '' ? slider.max : max;
  $('#budget-output').textContent = max === '' ? 'Any budget' : '฿' + Number(max).toLocaleString('en-US');
}
function chips(){const data=new FormData(filterForm);const labels={q:'Search',offer:'Offer',type:'Type',min:'Min ฿',max:'Max ฿',beds:'Bedrooms',baths:'Bathrooms',size:'Min m²',land:'Land m²',guests:'Guests',term:'Term',period:'Price basis',now:'Recently marked available',area:'Area',feature:'Amenity'};const chips=[];for(const [key,value]of data){if(value&&labels[key])chips.push({key,value,label:`${labels[key]}: ${value==='1'&&key==='now'?'yes':value}`});}if(savedOnly)chips.push({key:'saved',value:'1',label:'Saved properties'});$('#saved-open').setAttribute('aria-pressed',String(savedOnly));$('#active-filters').innerHTML=chips.map((c,i)=>`<button class="chip" data-chip="${i}" aria-label="Remove ${esc(c.label)}">${esc(c.label)} <span>×</span></button>`).join('');$$('[data-chip]').forEach(b=>b.onclick=()=>{const c=chips[Number(b.dataset.chip)];if(c.key==='saved'){toggleSaved();return;}else if(['area','feature'].includes(c.key))$$(`input[name="${c.key}"]`).find(x=>x.value===c.value).checked=false;else {const el=filterForm.elements[c.key];if(el.type==='checkbox')el.checked=false;else el.value='';}syncAreaPicker();page=1;search();});}
function searchAreaValues(areas) {
  const customKeys = new Set(areas.filter(area => !isCatalogueArea(area)).map(areaOptionKey));
  if (!customKeys.size) return areas;
  const variants = facets.map(property => property.location).filter(location => customKeys.has(areaOptionKey(location)));
  return [...new Set([...areas, ...variants])];
}
function cancelSearch() {
  clearTimeout(searchTimer);
  requestId++;
  abort?.abort();
  $('#results').removeAttribute('aria-busy');
}
async function search({persist=true,initial}={}){
  cancelSearch();
  syncBudget();
  if (currentProperty) return;
  if (!collectionReady) {
    // The initial request will read the latest inputs once the options exist.
    if (!collectionPromise) return loadCollection({retry:true});
    return;
  }
  const n=requestId;
  abort=new AbortController();
  if(persist)persistFilters();
  chips();
  if (!filterForm.checkValidity()) {
    $('#result-count').textContent = $('#budget-error').textContent || 'Check the numbers in your filters.';
    $('#pagination').replaceChildren();
    stopObservingGalleryPhotos($('#results'));
    $('#results').replaceChildren();
    $('#results').removeAttribute('aria-busy');
    return;
  }
  $('#result-count').textContent='Finding your next chapter…';$('#results').setAttribute('aria-busy','true');try{const params=formParams();const isDefault=params.page===1&&params.sort==='newest'&&!params.ids&&!params.areas.length&&!params.features.length&&searchKeys.every(key=>!params[key]);const result=initial&&isDefault?initial:await api.search({...params,areas:searchAreaValues(params.areas)},{signal:abort.signal});if(n!==requestId||currentProperty)return;if(!result.rows.length&&page>1){page=1;return search();}result.rows.forEach(p=>cache.set(p.id,p));$('#result-count').textContent=`${result.count} ${result.count===1?'property':'properties'}${savedOnly?' saved':''}`;$('#results').className='property-grid results-grid'+(viewList?' list-view':'');stopObservingGalleryPhotos($('#results'));$('#results').innerHTML=result.rows.length?result.rows.map(property=>card(property,{deferPhoto:true})).join(''):`<div class="empty"><span class="sun-mark"><img class="brand-emblem" src="/brand-mark.png" width="40" height="33" alt=""></span><h3>Your place is still out there.</h3><p>${savedOnly?'Tap the heart on any property to save it here.':'Try a wider area, a different budget, or fewer preferences.'}</p><button class="btn outline" id="empty-clear">Explore all properties <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></button><p class="empty-contact"><a href="https://wa.me/66960122530">Or tell us what you’re looking for</a></p></div>`;$('#empty-clear')?.addEventListener('click',clearFilters);const total=Math.ceil(result.count/12);const pages=[];for(let i=1;i<=total;i++)if(i===1||i===total||Math.abs(i-page)<3)pages.push(i);$('#pagination').innerHTML=pages.map(i=>`<button ${i===page?'aria-current="page"':''} data-page="${i}" aria-label="Go to page ${i}">${i}</button>`).join('');$$('[data-page]').forEach(b=>b.onclick=()=>{page=Number(b.dataset.page);
  showCollection(filterSnapshot(collectionUrl()));});observeGalleryPhotos($('#results'));syncFavorites();}catch(error){if(error.name==='AbortError'||n!==requestId)return;$('#pagination').replaceChildren();$('#result-count').textContent='Unable to load properties';stopObservingGalleryPhotos($('#results'));$('#results').innerHTML='<div class="empty"><h3>A little pause in paradise.</h3><p>We couldn’t load the collection. Please check your connection and try again.</p><button id="retry" class="btn">Try again <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></button></div>';$('#retry').onclick=()=>search();}finally{if(n===requestId)$('#results').removeAttribute('aria-busy');}}
function clearFilters(){filterForm.reset();syncAreaPicker();$('#sort').value='newest';savedOnly=false;page=1;persistFilters();search();}
function setFilter(values) {
  const url = collectionUrl();
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
  }
  showCollection({url, state:null});
}
const areaQuery = $('#area-query');
const collectionUrl = () => new URL('/#explore', location.origin);
let beforeSaved;

function showCollection({url, state}) {
  openFilters(false);
  if ($('#home-page').hidden) showHome();
  history.pushState(state, '', url);
  void loadCollection();
  $('#explore').focus({preventScroll:true});
  $('#explore').scrollIntoView();
}

function toggleSaved() {
  if (savedOnly && !currentProperty) {
    showCollection(beforeSaved ?? {url:collectionUrl(), state:null});
    return;
  }
  if (!savedOnly) beforeSaved = filterSnapshot(collectionUrl());
  const url = collectionUrl();
  url.searchParams.set('saved', '1');
  showCollection({url, state:null});
}

function goToMapArea(area) {
  setFilter({area});
}

const mapAreaForm = $('#island-area-form');
mapAreaForm.onsubmit = event => {
  event.preventDefault();
  goToMapArea(new FormData(mapAreaForm).get('area'));
};

const mapStage = $('#island-stage');
let mapLoading = false;
let mapDownload;
function loadMap() {
  if (mapLoading) return;
  mapLoading = true;

  const textureUrl = typeof __MAP_TEXTURE_URL__ === 'string' ? __MAP_TEXTURE_URL__ : '/phuket-map-textures.bin';
  const textures = fetch(textureUrl, {priority:'high'})
    .then(async response => {
      if (!response.ok) throw new Error('Unable to load map textures');
      const pack = await response.blob();
      if (pack.size < 5) throw new Error('Incomplete map textures');
      const header = await pack.slice(0, 4).arrayBuffer();
      const split = 4 + new DataView(header).getUint32(0);
      if (split <= 4 || split >= pack.size) throw new Error('Invalid map textures');
      return {
        elevation: pack.slice(4, split, 'image/png'),
        surface: pack.slice(split, pack.size, 'image/webp')
      };
    })
    .catch(() => null)
    .finally(() => { mapDownload = undefined; });
  mapDownload = textures;

  import('./phuket-map.mjs?v=2')
    .then(({mountPhuketMap}) => mountPhuketMap(mapStage, textures))
    .catch(error => { console.error(error); $('#island-map-status').textContent = 'Map unavailable. Browse all Phuket areas below.'; });
}
if (location.hash === '#phuket-map' && !$('#home-page').hidden) loadMap();
for (const link of $$('a[href="/#phuket-map"]')) {
  link.addEventListener('click', event => {
    if (modifiedClick(event)) return;
    if ($('#home-page').hidden || link.pathname !== location.pathname || link.search !== location.search) return;
    loadMap();
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(history.state, '', link.hash);
    mapStage.focus({preventScroll:true});
    $('#phuket-map').scrollIntoView({behavior:'instant'});
  });
}
if ('IntersectionObserver' in window) {
  const mapObserver = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    mapObserver.disconnect();
    loadMap();
  }, {rootMargin: '180px'});
  mapObserver.observe(mapStage);
} else {
  $('#island-map-status').textContent = 'Browse all Phuket areas below.';
}

function syncAreaPicker() {
  const query = areaQuery.value.trim().toLowerCase();
  const matchKey = areaOptionKey(query);
  let visibleCount = 0;
  $$('#location-filters .check').forEach(label => {
    const name = label.querySelector('input').value;
    label.hidden = Boolean(query) && !name.toLowerCase().includes(query) && areaOptionKey(name) !== matchKey;
    if (!label.hidden) visibleCount++;
  });
  $('#area-feedback').hidden = visibleCount > 0 || !query;
}

areaQuery.oninput = syncAreaPicker;

function populateAreas() {
  const locations = facets.map(property => property.location);
  const groups = areaGroups(locations);
  const hero = $('#hero-location');
  const selected = hero.value;
  hero.innerHTML = '<option value="">Anywhere in Phuket</option>' + groups.map(([district, areas]) =>
    `<optgroup label="${esc(district)}">${areas.map(area => `<option>${esc(area)}</option>`).join('')}</optgroup>`
  ).join('');
  hero.value = groups.some(([, areas]) => areas.includes(selected)) ? selected : '';
  const allAreas = groups.flatMap(([, areas]) => areas).sort((a, b) => a.localeCompare(b, 'en'));
  $('#location-filters').innerHTML = allAreas.map(area =>
    `<label class="check"><input name="area" type="checkbox" value="${esc(area)}">${esc(area)}</label>`
  ).join('');
  syncAreaPicker();
  $('#area-directory').innerHTML = groups.map(([district, areas]) =>
    `<div><h3>${esc(district)}</h3><ul>${areas.map(area =>
      `<li><a href="/?area=${encodeURIComponent(area)}#explore" data-area="${esc(area)}">${esc(area)}</a></li>`
    ).join('')}</ul></div>`
  ).join('');
}
function populateFacets(){populateAreas();const types=[...new Set(facets.map(p=>p.property_type))].sort();
  for (const type of ['Condo or Apartment', 'Villa']) if (!types.includes(type)) types.push(type);
  const features=[...new Set(facets.flatMap(p=>p.features||[]))].sort();$('#type-filter').innerHTML='<option value="">All types</option>'+types.map(x=>`<option>${esc(x)}</option>`).join('');$('#amenity-filters').innerHTML=features.map(x=>`<label class="check"><input name="feature" type="checkbox" value="${esc(x)}">${esc(x)}</label>`).join('');const max=Math.ceil(Math.max(...facets.map(p=>Number(p.price)),1000000)/5000)*5000;$('#budget-slider').max=String(max);$('#budget-slider').value=String(max);const hasLand=facets.some(p=>p.details?.land_sqm);const hasGuests=facets.some(p=>p.details?.max_guests);const hasTerm=facets.some(p=>p.details?.rental_term);const hasNow=facets.some(p=>p.details?.availability_confirmed_on&&p.details?.available_now);for(const [key,supported]of [['land',hasLand],['guests',hasGuests],['term',hasTerm],['now',hasNow]])filterForm.elements[key].closest('label').hidden=!supported;}
// The browser's native lazy-loading distance can queue several screens of
// gallery photos when visitors jump straight to the map on a slow connection.
function showGalleryPhoto(photo) {
  if (!photo.isConnected || !photo.dataset.src) return;
  photo.src = photo.dataset.src;
  delete photo.dataset.src;
}

const galleryPhotoObserver = typeof IntersectionObserver === 'undefined' ? null :
  new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      galleryPhotoObserver.unobserve(target);
      if (mapDownload && location.hash === '#phuket-map') mapDownload.then(() => showGalleryPhoto(target));
      else showGalleryPhoto(target);
    }
  }, {rootMargin:'120px 0px'});

function observeGalleryPhotos(root) {
  enablePreviews(root);
  for (const photo of root.querySelectorAll('img[data-src]')) {
    if (galleryPhotoObserver) galleryPhotoObserver.observe(photo);
    else showGalleryPhoto(photo);
  }
}

function stopObservingGalleryPhotos(root) {
  stopPreviews(root);
  if (!galleryPhotoObserver) return;
  for (const photo of root.querySelectorAll('img[data-src]')) galleryPhotoObserver.unobserve(photo);
}

async function homeContent(initialRows){try{const rows=initialRows??await api.highlights();
const homeGalleries = ['#featured-results', '#area-grid', '#collection-grid'].map(selector => $(selector));
homeGalleries.forEach(stopObservingGalleryPhotos);rows.forEach(p=>cache.set(p.id,p));const featured=rows.filter(p=>p.featured);$('#featured-title').innerHTML=featured.length?'Featured <em>island retreats.</em>':'New to <em>the collection.</em>';$('#featured-results').innerHTML=(featured.length?featured:rows).slice(0,3).map(property=>card(property,{deferPhoto:true})).join('');
$('#area-grid').innerHTML=discoveryAreas.map(area=>`<a class="area-card reveal" href="/?area=${encodeURIComponent(area.area)}#explore" data-area="${esc(area.area)}"><img data-src="${esc(discoveryPhoto(area.key))}" alt="${esc(area.alt)}" loading="lazy" width="640" height="800"><small>EXPLORE THE NEIGHBORHOOD</small><h3>${esc(area.name)}</h3><div class="area-caption">${esc(area.caption)}</div><span><svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></span></a>`).join('');
const configs=[{key:'villas',title:'Villas & private escapes',label:'ROOM TO BREATHE',alt:'Illustrative private pool villa with a tranquil terrace',filter:{type:'Villa'}},{key:'apartments',title:'Coastal apartments',label:'YOUR ISLAND HIDEAWAY',alt:'Illustrative contemporary apartment interior',filter:{type:'Condo or Apartment'}},{key:'long-stay',title:'A longer kind of stay',label:'MAKE YOURSELF AT HOME',alt:'Illustrative light-filled living room with natural furnishings',filter:{offer:'rent',period:'month'}},{key:'ownership',title:'Your own place in Phuket',label:'A NEW CHAPTER',alt:'Illustrative modern home with a pool',filter:{offer:'sale'}}];
$('#collection-grid').innerHTML=configs.map((c,i)=>`<a class="collection-card reveal" href="/?${new URLSearchParams(c.filter)}#explore" data-collection="${i}"><img data-src="${esc(discoveryPhoto(c.key))}" alt="${esc(c.alt)}" loading="lazy" width="1200" height="627"><p>${c.label}</p><h3>${c.title}</h3><span>Find your place <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></span></a>`).join('');
$$('[data-collection]').forEach(a=>a.onclick=e=>{if(modifiedClick(e))return;e.preventDefault();setFilter(configs[Number(a.dataset.collection)].filter);});
syncFavorites();observe();homeGalleries.forEach(observeGalleryPhotos);}catch{$('#featured-results').innerHTML='<p>Explore the full collection below, or contact us directly.</p>';}}
const heroPhotoCreditSlot = $('#hero-photo-credit');
if (['/', '/index.html'].includes(location.pathname) && !heroPhotoCreditSlot.hasChildNodes()) {
  heroPhotoCreditSlot.innerHTML = heroPhotoCredit(config.heroImage);
}

let detailRequest = 0;
let stopListingViews = ()=>{};
function showHome(){
  stopListingViews();
  detailRequest++;
  heroPhotoCreditSlot.innerHTML = heroPhotoCredit(config.heroImage);
  $('#lightbox').close();
  currentProperty = null;
  document.body.classList.remove('detail-mode');
  $('#detail-page').hidden = true;
  $('#detail-page').replaceChildren();
  $('#home-page').hidden = false;
  const hero = $('.hero-photo-element[data-src]');
  if (hero) {
    hero.src = hero.dataset.src;
    delete hero.dataset.src;
  }
  document.title = 'Phuket Property for Rent & Sale | Phuket Living';
  $('meta[name=description]').content = 'Find condos, apartments, houses and pool villas for rent or sale in Phuket. Browse monthly rentals in Patong, Kata, Karon, Bang Tao, Rawai and more.';
  $('#server-content')?.remove();
}
function detailMarkup(p,preview=false){const imgs=(p.image_paths||[]);const video=listingVideoUrl(p);const d=p.details||{};const facts=[...roomFacts(p),...(p.size_sqm?[[Number(p.size_sqm).toLocaleString(),'m² interior']]:[]),...(d.land_sqm?[[Number(d.land_sqm).toLocaleString(),'m² land']]:[]),...(d.max_guests?[[d.max_guests,Number(d.max_guests)===1?'guest':'guests']]:[])];const details=[['Furnishing',d.furnishing],['Pet policy',d.pet_policy],['Rental duration',({short:'Short term',long:'Long term',flexible:'Flexible'})[d.rental_term]],['Minimum rental',d.minimum_duration],['Deposit & payment',d.deposit_terms],['Electricity',d.electricity_terms],['Water',d.water_terms],['Other conditions',d.other_terms],['Availability',d.availability_notes],['Available from',d.available_from],['Availability confirmed',d.availability_confirmed_on]].filter(x=>x[1]);return `<div class="detail-wrap"><div class="detail-breadcrumb"><a href="/#explore" data-back>← Back to the collection</a><span>${preview?'PRIVATE PREVIEW':esc(p.property_type)+' · PHUKET'}</span></div><div class="detail-title-row"><div><p class="eyebrow">${esc(p.location)} · ${p.offer==='sale'?'FOR SALE':'FOR RENT'}</p><h1 tabindex="-1">${esc(cleanTitle(p.title))}</h1><p>${esc(p.property_type)} · ${esc(p.location)}, Phuket</p>${!preview?'<p class="listing-activity" id="listing-activity" role="status" aria-live="polite" title="Estimated page activity. Repeat visits can count." hidden></p>':''}</div><div>${favoriteButton(p,'detail-favorite')}${!preview?'<button class="btn outline small" data-detail-share>Share listing <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></button>':''}</div></div>${imgs.length?`<div class="detail-gallery ${imgs.length===1?'single':''}">${imgs.slice(0,3).map((img,i)=>`<button data-gallery="${i}" aria-label="View photo ${i+1}: ${esc(photoAlt(p,i))}"><img ${i?'data-src':'src'}="${esc(webImage(img))}" alt="${esc(photoAlt(p,i))}" ${i?'loading="lazy" decoding="async" fetchpriority="low"':'fetchpriority="high" decoding="async"'} width="1200" height="850"></button>`).join('')}<button type="button" class="gallery-more" id="gallery-open">⊞ View ${imgs.length} ${imgs.length===1?'photo':'photos'}</button></div>`:video?'':'<div class="empty"><p>Photos have not yet been added to this listing.</p></div>'}${video?`<section class="listing-video"><h2>Property video</h2><video controls playsinline preload="none" src="${esc(video)}" aria-label="Property video"></video><p class="feedback" role="status" hidden></p></section>`:''}<div class="detail-layout"><div><div class="detail-facts">${facts.map(([n,l])=>`<span><strong>${esc(n)}</strong>${l}</span>`).join('')}</div><section class="detail-section"><p class="eyebrow">WELCOME TO YOUR NEXT CHAPTER</p><h2>About this property</h2><p class="description">${esc(p.description)}</p></section>${p.features?.length?`<section class="detail-section"><h2>The details that matter</h2><div class="detail-amenities">${p.features.map(f=>`<span>${esc(f)}</span>`).join('')}</div></section>`:''}${details.length?`<section class="detail-section"><h2>Good to know</h2><dl class="detail-terms">${details.map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>`:''}<section class="detail-section"><h2>Your corner of Phuket</h2><p>${esc(p.location)}, Phuket, Thailand</p><p class="detail-location-note">Contact us for the precise location and a private viewing.</p>${d.map_url&&/^https:\/\/(www\.)?(google\.com\/maps|maps\.google\.com|maps\.app\.goo\.gl)\//.test(d.map_url)?`<a class="text-link" href="${esc(d.map_url)}" target="_blank" rel="noopener">View owner-provided map <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></a>`:''}${d.nearby_verified?`<details class="details-accordion"><summary>Nearby places · listing information</summary><p class="description">${esc(d.nearby_verified)}</p></details>`:''}</section><p class="reference">REFERENCE: ${esc(ref(p))}<br>PROPERTY ID: ${esc(p.id)}</p></div><aside class="inquiry-card"><strong class="detail-price">${price(p)} <small>${period(p)}</small></strong><p>${p.offer==='sale'?'Make your next move.':'Your next island chapter starts here.'}</p><div class="field-pair"><label>Preferred arrival<input type="date" id="inquiry-start"></label><label>Preferred departure<input type="date" id="inquiry-end"></label></div><label>Guests for this inquiry<input id="inquiry-guests" type="number" min="1" max="${d.max_guests||100}" placeholder="Number of guests"></label><a class="btn" id="inquiry-whatsapp" href="${esc(whatsapp(p))}" target="_blank" rel="noopener">Ask on WhatsApp <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></a><a class="btn outline" id="inquiry-viewing" href="${esc(whatsapp(p,'I would like to request a viewing'))}" target="_blank" rel="noopener">Request a viewing on WhatsApp <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></a>${!preview?'<button class="text-button" id="detail-copy">Copy property link</button>':''}<p class="inquiry-note">Inquiries are free. Confirm availability and all charges directly.<br>Opening WhatsApp shares listing details and any selected dates and guest count with WhatsApp.<br><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/refunds">Refunds</a></p></aside></div></div>${!preview?`<div class="mobile-inquiry"><strong>${price(p)}<small>${period(p)||(p.offer==='sale'?'Sale price':'Rental rate')}</small></strong><a class="btn" id="mobile-inquiry-whatsapp" href="${esc(whatsapp(p))}" target="_blank" rel="noopener">Inquire on WhatsApp <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></a></div>`:''}`;}
function renderDetail(property, preview) {
  const detail = $('#detail-page');
  const content = document.createElement('template');
  content.innerHTML = detailMarkup(property, preview);
  const serverPhoto = $('#server-content .preview-cover');
  const placeholder = $('[data-gallery="0"] img', content.content);
  if (serverPhoto && placeholder && new URL(serverPhoto.src).pathname === new URL(placeholder.getAttribute('src'), location.origin).pathname) {
    serverPhoto.classList.remove('preview-cover');
    serverPhoto.alt = placeholder.alt;
    placeholder.replaceWith(serverPhoto);
  }
  $('#home-page').hidden = true;
  detail.hidden = false;
  detail.replaceChildren(content.content);
  loadDetailGalleryPhotos();

}

const galleryDesktop=matchMedia('(min-width:601px)');
function loadDetailGalleryPhotos(){
  if(!galleryDesktop.matches)return;
  for(const photo of $$('#detail-page .detail-gallery img[data-src]')){
    photo.src=photo.dataset.src;
    delete photo.dataset.src;
  }
}
galleryDesktop.addEventListener?.('change',loadDetailGalleryPhotos);

function initialListing(id) {
  const source = $('#initial-listing');
  if (!source) return null;
  try {
    const property = JSON.parse(source.textContent);
    return property?.id === id ? property : null;
  } catch {
    return null;
  }
}

async function openProperty(id,{push=true,property,preview=false}={}){try{const ticket=++detailRequest;const p=property||cache.get(id)||await api.get(id);if(ticket!==detailRequest)return;if(!p){if(!push)location.replace('/#explore');else toast('This listing is unavailable or is no longer published.');return;}cancelSearch();cache.set(p.id,p);currentProperty=p;if(push&&!preview){clearTimeout(searchTimer);if(location.pathname==='/'||location.pathname==='/index.html')persistFilters();history.pushState({collection:location.href,searchText:history.state?.searchText},'','/property/'+p.id);}stopListingViews();renderDetail(p,preview);
if(!preview)stopListingViews=watchListingViews(p.id,$('#listing-activity'),{readOnly:api.isLoggedIn()});
const player=$('#detail-page .listing-video video');
if(player)player.addEventListener('error',()=>{const note=player.nextElementSibling;note.hidden=false;note.textContent='This video is unavailable or cannot play on your device.';});
document.body.classList.add('detail-mode');
heroPhotoCreditSlot.replaceChildren();
$('#server-content')?.remove();
document.title = cleanTitle(p.title) + ' | Phuket Living';
$('meta[name=description]').content = p.description.slice(0, 160);
const back = filterSnapshot(collectionUrl());
if (history.state?.collection) {
  const previous = new URL(history.state.collection,location.origin);
  if (previous.origin === location.origin && ['/', '/index.html'].includes(previous.pathname)) {
    previous.hash = 'explore';
    back.url = previous;
    back.state = {searchText:history.state.searchText};
  }
}
const backLink = $('#detail-page [data-back]');
backLink.href = back.url;
backLink.onclick = event => {
  if (modifiedClick(event)) return;
  event.preventDefault();
  if (history.state?.collection && new URL(history.state.collection,location.origin).hash === '#explore') history.back();
  else showCollection(back);
};
$('#detail-page [data-detail-share]')?.addEventListener('click', () => share(p));
$('#detail-copy')?.addEventListener('click', () => copy(link(p)));
$$('[data-gallery]').forEach(button => {
  button.onclick = () => openGallery(p, Number(button.dataset.gallery));
});
$('#gallery-open')?.addEventListener('click', () => openGallery(p, 0));

const start = $('#inquiry-start');
const end = $('#inquiry-end');
const guests = $('#inquiry-guests');
const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
if (p.offer === 'sale') {
  start.closest('.field-pair').hidden = true;
  guests.closest('label').hidden = true;
}
start.min = today;
end.min = today;
const inquiryLinks = [$('#inquiry-whatsapp'), $('#mobile-inquiry-whatsapp')].filter(Boolean);
const viewingLink = $('#inquiry-viewing');
function updateInquiry() {
  end.min = start.value || today;
  end.setCustomValidity(end.value && start.value && end.value <= start.value ? 'Departure must be after arrival.' : '');
  const extras = [
    start.value ? 'Preferred arrival: ' + start.value : '',
    end.value ? 'Preferred departure: ' + end.value : '',
    guests.value ? 'Guests: ' + guests.value : '',
  ].filter(Boolean).join('\n');
  const href = p.offer === 'sale' ? whatsapp(p) : whatsapp(p, 'I would like to ask about availability', extras);
  for (const inquiryLink of inquiryLinks) inquiryLink.href = href;
  viewingLink.href = whatsapp(p,'I would like to request a viewing',extras);
}
for (const input of [start, end, guests]) input.addEventListener('input', updateInquiry);
for (const inquiryLink of [...inquiryLinks,viewingLink]) {
  inquiryLink.onclick = event => {
    updateInquiry();
    if (!start.reportValidity() || !end.reportValidity() || !guests.reportValidity()) event.preventDefault();
  };
}
syncFavorites();
$('#detail-page h1').focus({preventScroll:true});
window.scrollTo({top:0, behavior:'instant'});
}catch{toast('Unable to load this listing. Please try again.');}}
const lightbox = $('#lightbox');
let pendingPhoto;
function cancelPendingPhoto(){
  if (!pendingPhoto) return;
  pendingPhoto.onload = pendingPhoto.onerror = null;
  pendingPhoto.removeAttribute('src');
  pendingPhoto = null;
}
lightbox.addEventListener('close', () => {
  if (lightbox.open) return;
  cancelPendingPhoto();
  $('#lightbox-image').removeAttribute('src');
});

function openGallery(p, index) {
  const gallery = p.image_paths;
  const prev = $('#lightbox-prev'), next = $('#lightbox-next');
  const stage = $('.lightbox-stage', lightbox);
  let swipeStart;
  function show() {
    cancelPendingPhoto();
    const path = gallery[index];
    const shown = $('#lightbox-image');
    const tile = $('#detail-page [data-gallery="' + index + '"] img');
    const preview = tile?.complete && tile.naturalWidth && tile.currentSrc;
    const alt = photoAlt(p,index);
    $('#lightbox-count').textContent = String(index+1).padStart(2,'0') + ' / ' + String(gallery.length).padStart(2,'0');
    // The loaded tile and fullscreen photo are the same compressed asset.
    // Do not request it again or fetch adjacent gallery images automatically.
    const src=webImage(path);
    if(preview){
      shown.src=preview;
      shown.alt=alt;
      return;
    }
    if(shown.currentSrc===new URL(src,location.origin).href&&shown.complete&&shown.naturalWidth){
      shown.alt=alt;
      return;
    }
    const full=pendingPhoto=new Image();
    full.id='lightbox-image';
    full.alt=alt;
    full.fetchPriority='high';
    full.onload=()=>{
      if(pendingPhoto!==full||!lightbox.open)return;
      pendingPhoto=null;
      full.onload=full.onerror=null;
      shown.replaceWith(full);
    };
    full.onerror=()=>{
      if(pendingPhoto!==full||!lightbox.open)return;
      pendingPhoto=null;
      shown.removeAttribute('src');
      shown.alt='Photo unavailable. Swipe to another photo or try again.';
    };
    full.src=src;
  }
  function move(step) {
    if (gallery.length < 2) return;
    index = (index + step + gallery.length) % gallery.length;
    show();
  }
  prev.disabled = next.disabled = gallery.length < 2;
  prev.onclick = () => move(-1);
  next.onclick = () => move(1);
  lightbox.onkeydown = event => {
    if (event.key === 'ArrowRight') move(1);
    if (event.key === 'ArrowLeft') move(-1);
  };
  stage.ontouchstart = event => {
    swipeStart = event.touches.length === 1 ? event.touches[0] : null;
  };
  stage.ontouchcancel = () => { swipeStart = null; };
  stage.ontouchend = event => {
    const start = swipeStart, end = event.changedTouches[0];
    swipeStart = null;
    if (!start || !end || start.identifier !== end.identifier || event.touches.length) return;
    const step = swipeStep(end.clientX-start.clientX, end.clientY-start.clientY, stage.clientWidth);
    if (step) move(step);
  };
  lightbox.showModal();
  show();
}
function openFilters(open){const panel=$('#filter-panel');const returnFocus=!open&&panel.contains(document.activeElement)&&panel.classList.contains('open');panel.classList.toggle('open',open);document.body.classList.toggle('filters-visible',open);$('#filters-open').setAttribute('aria-expanded',String(open));if(open){areaQuery.value='';syncAreaPicker();panel.scrollTop=0;$('#filters-close').focus();}else if(returnFocus){$('#filters-open').focus();}}
$('#filters-open').onclick=()=>openFilters(true);
const mobileFilters = matchMedia('(max-width:850px)');
mobileFilters.addEventListener?.('change', () => openFilters(false));
$('#filter-panel').addEventListener('keydown', event => {
  if (event.key !== 'Tab' || !mobileFilters.matches) return;
  const first = $('#filters-close');
  const last = filterForm.querySelector('button[type=submit]');
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
$('#filters-close').onclick=()=>{openFilters(false);$('#filters-open').focus();};document.addEventListener('keydown',e=>{if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;openFilters(false);if($('#navigation').classList.contains('open')){$('#menu').click();$('#menu').focus();}});
filterForm.addEventListener('submit',e=>{e.preventDefault();page=1;search();openFilters(false);});filterForm.addEventListener('input',event=>{if(event.target===areaQuery)return;syncBudget();clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=1;search();},280);});$('#clear-filters').onclick=clearFilters;$('#sort').onchange=()=>{page=1;search();};$('#budget-slider').oninput=()=>{const slider=$('#budget-slider');const any=slider.value===slider.max;filterForm.elements.max.value=any?'':slider.value;syncBudget();};$('#view-toggle').onclick=()=>{viewList=!viewList;$('#results').classList.toggle('list-view',viewList);$('#view-toggle').setAttribute('aria-label',viewList?'Switch to grid view':'Switch to list view');$('#view-toggle').textContent=viewList?'⊞':'☷';};
$('#hero-search').onsubmit=e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.currentTarget));setFilter({area:f.location,offer:f.offer,beds:f.beds});};
$('#saved-open').onclick=toggleSaved;
window.addEventListener('storage', event => {
  if (event.key !== null && event.key !== 'phuket-living-saved') return;
  favorites.clear();
  for (const id of readFavorites()) favorites.add(id);
  syncFavorites();
  if (savedOnly && !currentProperty) search();
});
function modifiedClick(event) {return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;}
document.addEventListener('click',e=>{const fav=e.target.closest('[data-favorite]');if(fav){const id=fav.dataset.favorite;favorites.has(id)?favorites.delete(id):favorites.add(id);syncFavorites(true);if(savedOnly&&!currentProperty)search();return;}const p=e.target.closest('[data-property]');if(p&&!modifiedClick(e)){e.preventDefault();openProperty(p.dataset.property);return;}const s=e.target.closest('[data-share]');if(s){const p=cache.get(s.dataset.share);if(p)share(p);return;}const area=e.target.closest('[data-area]');if(area&&!modifiedClick(e)){e.preventDefault();setFilter({area:area.dataset.area});}const close=e.target.closest('[data-close]');if(close)close.closest('dialog').close();});
$('#menu').onclick=()=>{const open=$('#navigation').classList.toggle('open');$('#menu').setAttribute('aria-expanded',String(open));$('#menu').textContent=open?'✕':'☰';};$('#navigation').onclick=()=>{$('#navigation').classList.remove('open');$('#menu').setAttribute('aria-expanded','false');$('#menu').textContent='☰';};window.addEventListener('scroll',()=>$('#header').classList.toggle('scrolled',scrollY>30),{passive:true});
$('#photo-credits-open').onclick=()=>{let dialog=$('#photo-credits-dialog');if(!dialog){dialog=document.createElement('dialog');dialog.id='photo-credits-dialog';dialog.setAttribute('aria-labelledby','photo-credits-title');document.body.append(dialog);}dialog.innerHTML='<div class="dialog-heading"><h2 id="photo-credits-title">Photo credits</h2><button class="icon-btn" data-close aria-label="Close photo credits">✕</button></div><p>Area and collection images are credited below. Collection photos are illustrative. Images are resized and may be cropped for display. Report copyright concerns through our <a href="/terms#copyright">copyright contact</a>.</p>'+photoCredits.map(p=>`<p class="photo-credit"><a href="${esc(p.source)}" target="_blank" rel="noopener">${esc(p.key==='bang-tao'?'Bang Tao Beach (area guide)':p.key.replace(/-/g,' '))}</a> — ${esc(p.author)} · <a href="${esc(p.licenseUrl)}" target="_blank" rel="noopener">${esc(p.license)}</a></p>`).join('');dialog.showModal();};
function propertyId(){return (location.pathname.match(/^\/property\/([a-f0-9-]{36})\/?$/i)?.[1]||new URL(location.href).searchParams.get('property'))?.toLowerCase();}
window.addEventListener('popstate', () => {
  clearTimeout(searchTimer);
  openFilters(false);
  const id = propertyId();
  if (id) {
    cancelSearch();
    if (currentProperty?.id !== id) openProperty(id, {push:false});
    return;
  }
  const fromDetail = $('#home-page').hidden;
  showHome();
  void loadCollection();
  if (fromDetail && location.hash === '#explore') {
    $('#explore').focus({preventScroll:true});
    $('#explore').scrollIntoView({behavior:'instant'});
  }
});
function bindContactForm(){const contact=$('#contact-form');contact.onsubmit=async e=>{e.preventDefault();const b=contact.querySelector('button'),note=contact.querySelector('.feedback');b.disabled=true;note.textContent='Sending your inquiry…';try{const data=new FormData(contact);data.set('kind','message');await api.sendForm(data);contact.reset();note.textContent='Your inquiry was sent.';}catch(error){note.textContent=error.message;}finally{b.disabled=false;}};}
let collectionReady=false,collectionPromise,collectionTicket=0,changedDuringLoad=false;
function markChanged() {
  if (!collectionReady) changedDuringLoad=true;
}
filterForm.addEventListener('input', event=>{
  if (event.target!==areaQuery) markChanged();
});
$('#sort').addEventListener('change',markChanged);
async function loadCollection({refresh=false,retry=false}={}){
  const ticket=++collectionTicket;
  try{
    cancelSearch();
    if(refresh)collectionReady=false;
    if(!retry){changedDuringLoad=false;restoreFilters();}
    if(!collectionReady)$('#result-count').textContent='Finding your next chapter…';
    let initial;
    if(!collectionReady){
      if(!collectionPromise)collectionPromise=api.catalogue().then(async data=>{
        // A slow catalogue must not reset text, budget or area edits made
        // while the dynamic property types and amenities were loading.
        const areas = new FormData(filterForm).getAll('area');
        facets=data.facets;
        populateFacets();
        selectAreas(areas);
        restoreDynamicFilters(new URL(location.href).searchParams);
        await homeContent(data.highlights);
        collectionReady=true;
        return data.firstPage;
      }).finally(()=>{collectionPromise=null;});
      initial=await collectionPromise;
    }
    if(ticket!==collectionTicket||currentProperty||$('#home-page').hidden)return;
    await search({persist:!!initial && changedDuringLoad,initial});
    if(ticket===collectionTicket&&location.hash==='#explore'&&!currentProperty)$('#explore').scrollIntoView();
  }catch{
    if(ticket!==collectionTicket||currentProperty)return;
    stopObservingGalleryPhotos($('#results'));
    $('#pagination').replaceChildren();
    $('#results').innerHTML='<div class="empty"><h3>We’re having trouble connecting.</h3><p>Check your connection and try again, or contact us directly.</p><button id="retry" class="btn">Try again</button> <a class="btn" href="https://wa.me/66960122530">Contact Phuket Living</a></div>';
    $('#retry').onclick=()=>{ $('#retry').disabled=true; void loadCollection({retry:true}); };
    $('#result-count').textContent='Connection unavailable';
    $('#featured-results').replaceChildren();
  }
}
async function openAdmin(){
  const {setupAdmin}=await import('./admin.mjs');
  await setupAdmin({api,openProperty,onChange:async()=>{
    cache.clear();collectionReady=false;
    if(!currentProperty)await loadCollection({refresh:true});
  }});
}
async function init(){
  syncFavorites();observe();bindContactForm();
  await api.restoreSession();
  if(/^\/studio\/?$/.test(location.pathname))await openAdmin();
  const initialId=propertyId();
  if(initialId){
    if(!$('#server-content[data-unavailable]'))await openProperty(initialId,{push:false,property:initialListing(initialId)});
    return;
  }
  await loadCollection();
}
populateAreas();
init();

