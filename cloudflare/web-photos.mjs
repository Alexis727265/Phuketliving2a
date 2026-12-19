import {validateJpeg} from '../backend/validation.mjs';
// Only called after the normal listing publication / editorial allow-list check.
// Keep derivatives out of the public path namespace and validate the original
// on every request, including conditional requests and re-published listings.
const profiles = [1080, 720];
const keyFor = (path, size) => 'display/v1/' + size + '/' + path + '.webp';
export const displayKeys = path => profiles.map(size => keyFor(path, size));

export function selectSize(bytes, smallerBytes, budget) {
  // If both versions fit, or neither does, keep the higher quality.
  return budget > 0 && budget <= 200000 && bytes > budget &&
    smallerBytes > 0 && smallerBytes <= budget ? 720 : 1080;
}

async function resize(env, path, source, size, ctx) {
  const original = await env.MEDIA.get('images/' + path, {onlyIf:{etagMatches:source.etag}});
  if (!original?.body) return null;
  const portrait = source.portrait;
  const longSide = size === 720 ? 1280 : 1920;
  const output = await env.IMAGES.input(original.body)
    .transform({fit:'scale-down', width:portrait ? size : longSide, height:portrait ? longSide : size})
    .output({format:'image/webp',quality:size === 720 ? 72 : 80});
  const response = output.response();
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/webp')) return null;
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength) return null;
  const key = keyFor(path,size);
  const options = {httpMetadata:{contentType:'image/webp'},customMetadata:{source:source.etag}};
  if (env.STAGING_READ_ONLY !== '1') {
    const write = env.MEDIA.put(key,bytes,options).catch(()=>null);
    if (ctx?.waitUntil) ctx.waitUntil(write);
    else await write;
  }
  return {size:bytes.byteLength,body:bytes};
}

export async function displayPhoto(req, env, path, ctx) {
  const url = new URL(req.url);
  if (url.searchParams.get('web') !== '1' || req.headers.has('range') || !env.IMAGES) return null;
  const budget = Number(url.searchParams.get('kb')) * 1000;
  const bucket = env.MEDIA;
  const [source,full,small] = await Promise.all([
    bucket.head('images/'+path),
    req.method==='GET' && !req.headers.has('if-none-match') ? bucket.get(keyFor(path,1080)) : bucket.head(keyFor(path,1080)),
    budget > 0 && budget <= 200000 ? bucket.head(keyFor(path,720)) : null
  ]);
  const discard = obj => { if(obj?.body?.cancel) void obj.body.cancel().catch(()=>{}); };
  if (!source?.etag) { discard(full); return null; }
  let dimensions;
  async function variant(size, cached) {
    if (cached?.customMetadata?.source === source.etag) return cached;
    discard(cached);
    if (req.method === 'HEAD') return null;
    if (!dimensions) {
      // Bound header reads, even for 8K originals. Stream the actual image to Images.
      const header=await bucket.get('images/'+path,{range:{offset:0,length:Math.min(1048576,source.size)},onlyIf:{etagMatches:source.etag}});
      if (!header?.body) return null;
      dimensions = validateJpeg(new Uint8Array(await header.arrayBuffer()), 1048576, 7680, 4320);
      if (!dimensions) return null;
    }
    return resize(env,path,{etag:source.etag,portrait:dimensions.height>dimensions.width},size,ctx);
  }
  const large = await variant(1080,full);
  if (!large) return null;
  const smaller = budget>0 && budget<=200000 && large.size>budget
    ? await variant(720,small).catch(()=>null) : null;
  const size = selectSize(large.size,smaller?.size,budget);
  if(size===720) discard(large);
  const selected = size === 720 ? smaller : large;
  const tag = 'W/"web-v1-' + size + '-' + source.etag + '"';
  const headers = {'content-type':'image/webp','cache-control':'private, no-cache, must-revalidate, no-transform',
    'x-content-type-options':'nosniff','etag':tag,'x-photo-profile':String(size)};
  if ((req.headers.get('if-none-match')||'').split(',').some(t=>[tag,'*'].includes(t.trim())))
    return new Response(null,{status:304,headers});
  headers['content-length'] = String(selected.size);
  if (req.method === 'HEAD') return new Response(null,{headers});
  const object = selected.body ? selected : await bucket.get(keyFor(path,size),{onlyIf:{etagMatches:selected.etag}});
  if (!object?.body) return null;
  return new Response(object.body,{headers});
}
