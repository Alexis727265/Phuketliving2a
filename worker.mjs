import {webImage} from './cloudflare/client.mjs';
import {roomLabels,listingReference} from './cloudflare/listing.mjs';
import {cloudRoute} from './cloudflare/api.mjs';
import {pruneListingActivity} from './cloudflare/listing-views.mjs';
import {property, search} from './cloudflare/store.mjs';
import {priceOnRequest,displayPrice,displayPeriod} from './pricing.mjs';
import {config} from './config.mjs';
import {heroPhotoCredit} from './discovery.mjs';
import {listingVideoUrl, validVideoPath, videoBucket} from './video.mjs';
import {homepageDescription, homepageTitle, rentalGuides, renderRentalGuide} from './rental-guides.mjs';
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clean=value=>String(value||'').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu,'').trim();
const headers={'x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY','permissions-policy':'camera=(),microphone=(),geolocation=()','strict-transport-security':'max-age=31536000; includeSubDomains','content-security-policy':`default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; font-src 'self'; img-src 'self' data: blob: ${config.url}; media-src 'self' blob: ${config.url}; connect-src 'self' ${config.url} ${config.url.replace(/\.supabase\.co$/, '.storage.supabase.co')} https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`};
const policyRoutes = new Set(['/privacy', '/terms', '/cookies', '/refunds']);
const publicOrigin = 'https://phuketliving.cc.cd';
const previousHostname = 'phuketliving.aleroy953.workers.dev';
const propertyPath = /^\/property\/([a-f0-9-]{36})\/?$/i;
function supportedEncodings(request) {
  const header=request.cf?.clientAcceptEncoding ?? request.headers.get('accept-encoding') ?? '';
  const quality={br:0,gzip:0};
  for (const value of header.split(',')) {
    const match=/^\s*(br|gzip)\s*(?:;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(value);
    if (match) quality[match[1].toLowerCase()]=Number(match[2] ?? 1);
  }
  return quality;
}
const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',mjs:'text/javascript; charset=utf-8',js:'text/javascript; charset=utf-8',svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png',webp:'image/webp',txt:'text/plain; charset=utf-8',json:'application/json',xml:'application/xml',bin:'application/octet-stream'};
async function query(path,send){const res=await send(config.url+'/rest/v1/pl2_properties?'+path,{headers:{apikey:config.publicKey,Authorization:'Bearer '+config.anonToken}});if(!res.ok)throw Error('Property service unavailable');return res.json();}

function meta(html,{title,description,url,photo}){return html.replace(/<title>[^<]*<\/title>/,()=>`<title>${escapeHTML(title)}</title>`).replace(/<meta name="description" content="[^"]*">/,()=>`<meta name="description" content="${escapeHTML(description)}">`).replace(/<meta property="og:title" content="[^"]*">/,()=>`<meta property="og:title" content="${escapeHTML(title)}">`).replace(/<meta property="og:description" content="[^"]*">/,()=>`<meta property="og:description" content="${escapeHTML(description)}">`).replace('</head>',()=>`<link rel="canonical" href="${escapeHTML(url)}"><meta property="og:url" content="${escapeHTML(url)}"><meta property="og:site_name" content="Phuket Living"><meta name="twitter:card" content="summary_large_image">${photo?`<meta property="og:image" content="${escapeHTML(photo)}"><meta name="twitter:image" content="${escapeHTML(photo)}">`:''}</head>`);}
const heroDisplay = config.heroImage;
const heroPreload = '<link rel="preload" as="image" href="' + heroDisplay + '" fetchpriority="high">';
function hideHomepage(html) {
  return html.replace(heroPreload, '')
    .replace('class="hero-photo-element" src=', 'class="hero-photo-element" data-src=')
    .replace('<div id="home-page">', '<div id="home-page" hidden>');
}

function inertJSON(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
async function serveVideo(request, path, send) {
  const responseHeaders = {...headers, 'cache-control': 'private, no-store'};
  const error = status => new Response(null, {status, headers: responseHeaders});
  if (!validVideoPath(path)) return error(404);

  const upstreamHeaders = {apikey: config.publicKey, authorization: 'Bearer ' + config.anonToken};
  const range = request.headers.get('range');
  if (range) upstreamHeaders.range = range;
  try {
    const upstream = await send(`${config.url}/storage/v1/object/authenticated/${videoBucket}/${path}`, {
      method: request.method, headers: upstreamHeaders, cache: 'no-store',
    });
    if (![200, 206, 416].includes(upstream.status)) {
      await upstream.body?.cancel();
      return error(upstream.status >= 500 ? 502 : 404);
    }
    for (const name of ['content-length', 'content-range', 'accept-ranges']) {
      if (upstream.headers.has(name) && (name !== 'content-length' || upstream.status !== 416)) {
        responseHeaders[name] = upstream.headers.get(name);
      }
    }
    responseHeaders['content-type'] = 'video/mp4';
    if (request.method === 'HEAD' || upstream.status === 416) {
      await upstream.body?.cancel();
      return new Response(null, {status: upstream.status, headers: responseHeaders});
    }
    return new Response(upstream.body, {status: upstream.status, headers: responseHeaders});
  } catch {
    return error(502);
  }
}
export function makeWorker(assets,digests={}){
const cssHref=digests['/styles.css'] ? '/styles.css?v='+digests['/styles.css'].slice(0,16) : '/styles.css';
const tags=new Map();
function assetETag(path,entry){
  if (digests[path]) return 'W/"'+digests[path]+'"';
  if(!tags.has(path))tags.set(path,(async()=>{
    const bytes=typeof entry==='string'?new TextEncoder().encode(entry):entry instanceof Blob?await entry.arrayBuffer():entry;
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    // Weak validators remain valid across transfer compression encodings.
    return 'W/"'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')+'"';
  })());
  return tags.get(path);
}
return {async fetch(request,env,ctx){const u=new URL(request.url);
const route=u.pathname, db=env?.DB;
const socialPath = route.replace(/\/$/, '');
const socialLanding = /^\/from\/(whatsapp|facebook|instagram)$/.test(socialPath);
const policyPath = route.replace(/(?:\.html|\/)$/, '');
const guide = db && rentalGuides.find(page => page.path === route.replace(/\/$/, ''));
const pathId = route.match(propertyPath)?.[1]?.toLowerCase();
const oldId = u.searchParams.get('property')?.toLowerCase();
if (db && u.hostname === previousHostname && ['GET', 'HEAD'].includes(request.method)) {
  const publicRoute = guide || pathId || policyRoutes.has(policyPath) || socialLanding
    || ['/', '/index.html', '/robots.txt', '/sitemap.xml'].includes(route);
  if (publicRoute) {
    const target = new URL(publicOrigin);
    target.pathname = route === '/index.html' ? '/' : route;
    if (guide) target.pathname = guide.path;
    if (pathId) target.pathname = '/property/' + pathId;
    if (policyRoutes.has(policyPath)) target.pathname = policyPath;
    target.search = u.search;
    if (oldId && /^[a-f0-9-]{36}$/i.test(oldId)) {
      target.pathname = '/property/' + oldId;
      target.searchParams.delete('property');
    }
    return Response.redirect(target, 301);
  }
}
if (db && ['/api/','/studio/api/','/images/','/videos/'].some(prefix=>route.startsWith(prefix)))return cloudRoute(request,env,ctx);
if (db && route==='/admin')return Response.redirect(u.origin+'/studio',302);
const image=path=>path ? u.origin+webImage(path) : '';
if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{...headers,Allow:'GET, HEAD'}});const send=env?.TEST_FETCH||fetch;const respond = (body, status = 200, type = 'text/html; charset=utf-8', extra = {}) => {
  if (env?.STAGING_READ_ONLY === '1' && type === mime.html) {
    if (!policyRoutes.has(route)) body = body.replace(/<script type="module" src="\/privacy-choices\.mjs(?:\?v=[a-f0-9]+)?"><\/script>/, '');
  }
  // Compress the HTML without enabling automatic scripts that bypass visitor consent.
  const gzip = type === mime.html && status === 200 && typeof body==='string' && body.length>1024 && supportedEncodings(request).gzip>0;
  const output = request.method === 'HEAD' ? null :
    gzip ? new Blob([body]).stream().pipeThrough(new CompressionStream('gzip')) : body;
  return new Response(output, {
    status, encodeBody: 'manual',
    headers: { ...headers, 'content-type': type, 'cache-control': type === mime.html ? 'no-cache, no-transform' : 'no-cache',
      ...(gzip ? {'content-encoding':'gzip', vary:'Accept-Encoding'} : {}),
      ...(env?.STAGING_READ_ONLY==='1'?{'x-robots-tag':'noindex, nofollow'}:{}), ...extra },
  });
};
// Avoid recompressing static content in a request. Keep transfer negotiation
// separate from the public URL, including HEAD and identity-only requests.
function precompressed(path,type,extra) {
  const {br,gzip}=supportedEncodings(request);
  const order=br>=gzip ? ['br','gzip'] : ['gzip','br'];
  for (const encoding of order) {
    if (!(encoding === 'br' ? br : gzip)) continue;
    const packed=assets[encoding+':'+path];
    if (packed) return respond(packed,200,type,{...extra,'content-encoding':encoding,vary:'Accept-Encoding'});
  }
  return null;
}
if (route === '/favicon.ico') return Response.redirect(u.origin+'/brand-mark.png',302);
if (db && ['/phuket-living-hero.webp','/phuket-living-share.jpg'].includes(route)) {
  return Response.redirect(u.origin+config.heroImage,302);
}
if (socialLanding && (route !== socialPath || u.search)) {
  return new Response(null, {status: 302, headers: {location: u.origin + socialPath, 'cache-control': 'no-store'}});
}
if(u.pathname.startsWith('/videos/'))return serveVideo(request,u.pathname.slice('/videos/'.length),send);
if(u.pathname==='/robots.txt'&&env?.STAGING_READ_ONLY==='1')return respond('User-agent: *\nDisallow: /\n',200,mime.txt);
if(u.pathname==='/robots.txt')return respond(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /studio\nSitemap: ${u.origin}/sitemap.xml\n`,200,mime.txt);
if (route === '/sitemap.xml') {
  try {
    const rows = db
      ? (await db.prepare("SELECT id,updated_at FROM pl2_properties WHERE status='published' ORDER BY created_at DESC").all()).results
      : await query('select=id,updated_at&status=eq.published&order=created_at.desc&limit=1000', send);
    const paths = ['/', ...policyRoutes, ...(db ? rentalGuides.map(page => page.path) : [])];
    const url = (path, updatedAt) => `<url><loc>${escapeHTML(u.origin + path)}</loc>${updatedAt ? `<lastmod>${escapeHTML(updatedAt.slice(0, 10))}</lastmod>` : ''}</url>`;
    const urls = paths.map(path => url(path)).concat(rows.map(row => url('/property/' + row.id, row.updated_at)));
    return respond(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, 200, mime.xml);
  } catch {
    return respond('Sitemap temporarily unavailable', 503, mime.txt);
  }
}
if (policyRoutes.has(policyPath)) {
  if (policyPath !== route) return Response.redirect(u.origin + policyPath, 308);
  return respond(assets[policyPath + '.html']);
}
if (guide) {
  if (guide.path !== route) return Response.redirect(new URL(guide.path + u.search, u.origin), 308);
  try {
    const {rows: listings} = await search(db, {offer: 'rent', period: 'month', areas: guide.names, max: guide.max, limit: 12});
    const page = renderRentalGuide(guide, listings, image, escapeHTML)
      .replace('href="/styles.css"','href="'+cssHref+'"');
    return respond(meta(page, {
      title: guide.heading + ' | Phuket Living',
      description: guide.description,
      url: u.origin + guide.path,
      photo: new URL(heroDisplay, u.origin).href,
    }));
  } catch (error) {
    console.error('Unable to load monthly rentals', error);
    return respond('Rental listings temporarily unavailable', 503, mime.txt, {'retry-after': '60'});
  }
}
const entry=assets[u.pathname];
if(entry&&u.pathname!=='/index.html'&&u.pathname!=='/') {
  const type=mime[u.pathname.split('.').at(-1)]||mime.txt;
  const tag=await assetETag(u.pathname,entry);
  // Browser cache static artwork/unchanged textures; code must revalidate to
  // keep a newly deployed page and its JS/CSS compatible.
  const graphics=/^(image\/|application\/octet-stream)/.test(type);
  const versioned=u.searchParams.get('v')===tag.slice(3,19);
  const cacheControl=versioned?'public, max-age=31536000, immutable':graphics?'public, max-age=900, must-revalidate, no-transform':'public, max-age=0, must-revalidate';
  const extra={'cache-control':cacheControl,etag:tag,...(graphics?{}:{vary:'Accept-Encoding'})};
  if((request.headers.get('if-none-match')||'').split(',').some(v=>v.trim()==='*'||v.trim().replace(/^W\//,'')===tag.replace(/^W\//,'')))
    return respond(null,304,type,extra);
  if (!graphics) {
    const packed=precompressed(route,type,extra);
    if (packed) return packed;
  }
  return respond(entry,200,type,extra);
}
const html=assets['/index.html'];if(!html)return respond('Website unavailable',503,mime.txt);
if(oldId&&/^[a-f0-9-]{36}$/i.test(oldId)){return Response.redirect(u.origin+'/property/'+oldId,301);}
if(pathId){try{const p=db ? await property(db,pathId) : (await query('select=*&status=eq.published&id=eq.'+encodeURIComponent(pathId)+'&limit=1',send))[0];if(!p)return respond(meta(hideHomepage(html),{title:'Property unavailable | Phuket Living',description:'This property is no longer published. Explore other homes in Phuket.',url:u.origin+u.pathname}).replace('</head>','<meta name="robots" content="noindex"></head>').replace('<main id="main" tabindex="-1">','<main id="main" tabindex="-1"><section id="server-content" class="detail-wrap" data-unavailable><h1>This property is unavailable.</h1><p>Explore the current collection or contact us for help.</p><a href="/#explore">Explore properties</a></section>'),404);
const title=clean(p.title)+' | Phuket Living',description=p.description.slice(0,160),photo=image(p.image_paths?.[0]);let rendered=meta(hideHomepage(html),{title,description,url:u.origin+'/property/'+p.id,photo});const structured={'@context':'https://schema.org','@type':'RealEstateListing',name:clean(p.title),url:u.origin+'/property/'+p.id,description:p.description,identifier:p.id,image:(p.image_paths||[]).map(image),datePosted:p.created_at,mainEntity:{'@type':p.property_type==='Apartment'||p.property_type==='Condo'?'Apartment':'Accommodation',name:clean(p.title),numberOfBedrooms:p.bedrooms,numberOfBathroomsTotal:p.bathrooms,address:{'@type':'PostalAddress',addressLocality:p.location,addressRegion:'Phuket',addressCountry:'TH'},...(p.size_sqm?{floorSize:{'@type':'QuantitativeValue',value:Number(p.size_sqm),unitCode:'MTK'}}:{})},offers:{'@type':'Offer',price:Number(p.price),priceCurrency:'THB',businessFunction:p.offer==='sale'?'http://purl.org/goodrelations/v1#Sell':'http://purl.org/goodrelations/v1#LeaseOut',priceSpecification:{'@type':'UnitPriceSpecification',price:Number(p.price),priceCurrency:'THB',...(p.price_period==='month'?{unitText:'per month'}:p.price_period==='day'?{unitText:'per night'}:{})}}};
if(priceOnRequest(p))delete structured.offers;
// JSON-LD stays inert and cannot close its own script element.
const imagePreload=photo?`<link rel="preload" as="image" href="${escapeHTML(photo)}" fetchpriority="high">`:'';
rendered=rendered.replace('</head>',()=>`${imagePreload}<script type="application/ld+json">${inertJSON(structured)}</script></head>`);const content=`<section id="server-content" class="detail-wrap">${db ? `<script type="application/json" id="initial-listing">${inertJSON(p)}</script>` : ''}<p class="eyebrow">${escapeHTML(p.location)} · ${p.offer==='sale'?'FOR SALE':'FOR RENT'}</p><h1>${escapeHTML(clean(p.title))}</h1>${photo?`<img src="${escapeHTML(photo)}" alt="${escapeHTML(p.details?.photo_alt?.[0] || clean(p.title)+' – property photo 1')}" width="1200" height="850" class="preview-cover" fetchpriority="high">`:''}${listingVideoUrl(p)?`<section class="listing-video"><h2>Property video</h2><video controls playsinline preload="none" src="${listingVideoUrl(p)}" aria-label="Property video"></video></section>`:''}<h2>${escapeHTML(displayPrice(p))} ${displayPeriod(p)}</h2><p>${[...roomLabels(p), ...(p.size_sqm ? [p.size_sqm+' m²'] : [])].map(escapeHTML).join(' · ')}</p><p class="description">${escapeHTML(p.description)}</p><p>${p.features.map(escapeHTML).join(' · ')}</p><a class="btn" href="https://wa.me/66960122530?text=${encodeURIComponent('Hello, I am interested in '+p.title+' (Reference: '+listingReference(p)+') '+u.origin+'/property/'+p.id)}">Inquire on WhatsApp ↗</a></section>`;
rendered=rendered.replace('<main id="main" tabindex="-1">',match=>match+content);return respond(rendered,200,mime.html,photo?{link:`<${photo}>; rel=preload; as=image; fetchpriority=high`}:{});
}catch{return respond(meta(html,{title:'Phuket Living — Property connection unavailable',description:'Please try again or contact Phuket Living on WhatsApp.',url:u.origin+u.pathname}),503);}}
if(!socialLanding&&!['/','/index.html','/admin','/studio','/studio/'].includes(u.pathname))return respond('<!doctype html><title>Page not found | Phuket Living</title><h1>Page not found</h1><a href="/">Return to Phuket Living</a>',404);
if ((route==='/' || route==='/index.html') && u.origin===publicOrigin && env?.STAGING_READ_ONLY!=='1') {
  const packed=precompressed('/',mime.html,{link:'<'+heroDisplay+'>; rel=preload; as=image; fetchpriority=high'});
  if (packed) return packed;
}
let rendered = meta(html, {title: homepageTitle, description: homepageDescription, url: u.origin + '/', photo: new URL(heroDisplay, u.origin).href});
if (['/admin','/studio','/studio/'].includes(route)) {
  rendered = rendered.replace('</head>', '<meta name="robots" content="noindex,nofollow"></head>');
} else {
  rendered = rendered.replace(/<script type="module" src="[^"]*\/main(?:\.bundle)?\.mjs(?:\?v=[a-f0-9]+)?">/, tag=>tag.replace('>', ' fetchpriority="low">'))
    .replace('</head>', '<link rel="preload" as="fetch" href="/api/catalogue" crossorigin="anonymous" fetchpriority="low"></head>')
    .replace('<div id="hero-photo-credit"></div>', `<div id="hero-photo-credit">${heroPhotoCredit(config.heroImage)}</div>`);
}
return respond(rendered, 200, mime.html, route==='/'||route==='/index.html'?{vary:'Accept-Encoding',link:`<${heroDisplay}>; rel=preload; as=image; fetchpriority=high`}:{});
},async scheduled(_event,env){await pruneListingActivity(env);}};}

