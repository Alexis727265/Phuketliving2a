import {validateJpeg} from '../backend/validation.mjs';

// Reuse existing copies of both sizes and delete them with their source.
const keyFor = (path, size = 720) => 'display/v1/' + size + '/' + path + '.webp';
export const displayKeys = path => [keyFor(path), keyFor(path,1080)];

async function resize(env, path, source, ctx, profile=720) {
  const options = {onlyIf:{etagMatches:source.etag}};
  // Recent uploads already have their validated orientation in R2. For older
  // JPEGs without a display copy, inspect a bounded header on cache miss only.
  let orientation = source.customMetadata?.orientation;
  if (orientation !== 'portrait' && orientation !== 'landscape') {
    const header = await env.MEDIA.get('images/'+path, {
      ...options, range:{offset:0, length:Math.min(1048576,source.size)}
    });
    if (!header?.body) return null;
    const {width,height} = validateJpeg(new Uint8Array(await header.arrayBuffer()),1048576,7680,4320);
    orientation = height > width ? 'portrait' : 'landscape';
  }
  const original = await env.MEDIA.get('images/'+path,options);
  if (!original?.body) return null;
  const portrait = orientation === 'portrait';
  const longSide = profile === 1080 ? 1920 : 1280;
  const output = await env.IMAGES.input(original.body)
    .transform({fit:'scale-down', width:portrait ? profile : longSide, height:portrait ? longSide : profile})
    .output({format:'image/webp',quality:profile === 1080 ? 80 : 72});
  const response = output.response();
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/webp')) return null;
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength) return null;
  if (env.STAGING_READ_ONLY !== '1') {
    const write = env.MEDIA.put(keyFor(path,profile),bytes,{
      httpMetadata:{contentType:'image/webp'},customMetadata:{source:source.etag}
    }).catch(()=>null);
    if (ctx?.waitUntil) ctx.waitUntil(write);
    else await write;
  }
  return {size:bytes.byteLength,body:bytes};
}

// Prepare new uploads in the private bucket while the editor finishes saving.
// A failed background job can be retried by the normal on-demand path.
export function prepareUploadedPhoto(env, path, object, ctx) {
  if (!ctx?.waitUntil || !env.IMAGES || env.STAGING_READ_ONLY==='1' || !object?.etag) return;
  ctx.waitUntil(resize(env,path,object).catch(()=>null));
}

// Only open the stored WebP stream and inspect metadata here. Do not read
// the original body, transform, write, or send anything until authorized.
export async function lookupDisplay(req, env, path, {admin=false,profile=720}={}) {
  const bucket = env.MEDIA;
  const key = keyFor(path,profile);
  const conditional = !admin && req.headers.get('if-none-match');
  const [source, cached] = await Promise.all([
    bucket.head('images/'+path),
    req.method === 'HEAD' || conditional ? bucket.head(key) : bucket.get(key)
  ]);
  return {source,cached,conditional,admin,profile};
}

export function discardDisplay(lookup) {
  const body=lookup?.cached?.body;
  if (body?.cancel) void body.cancel().catch(()=>{});
}

// Only called after a successful visibility check, editorial allow-list or
// admin check. Revalidate the source even for conditional requests.
export async function displayPhoto(req, env, path, ctx, lookup) {
  if (!lookup) return null;
  const {source,cached,conditional,admin,profile}=lookup;
  const valid = source?.etag && cached?.customMetadata?.source === source.etag;
  if (!valid) discardDisplay(lookup);
  if (!source?.etag) return null;
  const tag = 'W/"web-v1-' + profile + '-' + source.etag + '"';
  const headers = {
    'content-type':'image/webp','cache-control':admin ? 'private, no-store' : 'private, no-cache, must-revalidate, no-transform',
    'x-content-type-options':'nosniff','etag':tag,'x-photo-profile':String(profile)
  };
  if (valid && conditional && conditional.split(',').some(v=>[tag,tag.slice(2),'*'].includes(v.trim())))
    return new Response(null,{status:304,headers});
  let photo = cached;
  if (!valid) {
    if (req.method === 'HEAD' || !env.IMAGES) return null;
    photo = await resize(env,path,source,ctx,profile);
  } else if (req.method === 'GET' && !photo.body) {
    photo = await env.MEDIA.get(keyFor(path,profile),{onlyIf:{etagMatches:cached.etag}});
    if (!photo?.body) return null;
  }
  if (!photo) return null;
  headers['content-length'] = String(photo.size);
  return new Response(req.method === 'HEAD' ? null : photo.body,{headers});
}
