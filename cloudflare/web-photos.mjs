import {validateJpeg} from '../backend/validation.mjs';

// All public views share one versioned, size-bounded WebP derivative.
// Keep old keys recognizable so listing deletion also removes legacy copies.
export const targetPhotoBytes = 70_000;
export const maxPhotoBytes = 80_000;
const legacyKey = (path, size=720) => 'display/v1/' + size + '/' + path + '.webp';
const keyFor = path => 'display/v2/720/' + path + '.webp';
export const displayKeys = path => [keyFor(path),legacyKey(path),legacyKey(path,1080)];
const usable = (photo,source) => !!(source?.etag && photo?.customMetadata?.source === source.etag &&
  photo.size > 0 && photo.size <= maxPhotoBytes);
const cancel = object => { if(object?.body?.cancel)void object.body.cancel().catch(()=>{}); };

async function encode(env,stream,quality,bounds) {
  let transform=env.IMAGES.input(stream);
  if(bounds)transform=transform.transform({fit:'scale-down',...bounds});
  const result=await transform.output({format:'image/webp',quality});
  const response=result.response();
  if(!response.ok||!response.headers.get('content-type')?.startsWith('image/webp'))return null;
  const bytes=await response.arrayBuffer();
  return bytes.byteLength?bytes:null;
}

export async function compressDisplay(env,path,source) {
  // Existing 720p copies can be promoted verbatim when already within budget,
  // or serve as a small input for recompression rather than downloading 8K.
  const prior=await env.MEDIA.get(legacyKey(path)).catch(()=>null);
  let bytes;
  if(prior?.customMetadata?.source===source.etag&&prior.body){
    bytes=await new Response(prior.body).arrayBuffer();
    if(bytes.byteLength>0&&bytes.byteLength<=maxPhotoBytes)return bytes;
  }else cancel(prior);
  if(!env.IMAGES)return null;
  if(!bytes?.byteLength){
    const options={onlyIf:{etagMatches:source.etag}};
    let orientation=source.customMetadata?.orientation;
    if(orientation!=='portrait'&&orientation!=='landscape'){
      const header=await env.MEDIA.get('images/'+path,{...options,range:{offset:0,length:Math.min(1048576,source.size)}});
      if(!header?.body)return null;
      const {width,height}=validateJpeg(new Uint8Array(await header.arrayBuffer()),1048576,7680,4320);
      orientation=height>width?'portrait':'landscape';
    }
    const original=await env.MEDIA.get('images/'+path,options);
    if(!original?.body)return null;
    const portrait=orientation==='portrait';
    bytes=await encode(env,original.body,72,{width:portrait?720:1280,height:portrait?1280:720});
    if(!bytes)return null;
    if(bytes.byteLength<=maxPhotoBytes)return bytes;
  }
  // Keep the 720p intermediate as the retry source. Adapt quality to actual
  // bytes, not a fixed estimate; don't repeatedly download the full original.
  const intermediate=new Blob([bytes],{type:'image/webp'});
  const estimated=Math.max(12,Math.min(65,Math.round(72*targetPhotoBytes/bytes.byteLength)));
  for(const quality of [...new Set([estimated,Math.min(estimated,25),8])]){
    const next=await encode(env,intermediate.stream(),quality);
    if(next&&next.byteLength<=maxPhotoBytes)return next;
  }
  // Exceptionally complex photos may need a smaller fit to honor the budget.
  for(const width of [960,720,480]){
    const next=await encode(env,intermediate.stream(),25,{width,height:width});
    if(next&&next.byteLength<=maxPhotoBytes)return next;
  }
  return null;
}

async function resize(env,path,source,ctx){
  const bytes=await compressDisplay(env,path,source);
  if(!bytes)return null;
  if(env.STAGING_READ_ONLY!=='1'){
    const write=env.MEDIA.put(keyFor(path),bytes,{
      httpMetadata:{contentType:'image/webp'},customMetadata:{source:source.etag}
    }).catch(()=>null);
    if(ctx?.waitUntil)ctx.waitUntil(write);
    else await write;
  }
  return {size:bytes.byteLength,body:bytes};
}

// Prepare each new upload in the private bucket while the editor saves.
export function prepareUploadedPhoto(env,path,object,ctx){
  if(!ctx?.waitUntil||!env.IMAGES||env.STAGING_READ_ONLY==='1'||!object?.etag)return;
  ctx.waitUntil(resize(env,path,object).catch(()=>null));
}

// Start both independent lookups while the listing visibility check runs.
export async function lookupDisplay(req,env,path,{admin=false}={}){
  const bucket=env.MEDIA,key=keyFor(path);
  const conditional=!admin&&req.headers.get('if-none-match');
  const [source,cached]=await Promise.all([
    bucket.head('images/'+path),
    req.method==='HEAD'||conditional?bucket.head(key):bucket.get(key)
  ]);
  return {source,cached,conditional,admin};
}

export function discardDisplay(lookup){cancel(lookup?.cached);}

// Only called after publication or admin authorization. The same URL and
// ETag work in cards, inline galleries and fullscreen, including old aliases.
export async function displayPhoto(req,env,path,ctx,lookup){
  if(!lookup)return null;
  const {source,cached,conditional,admin}=lookup;
  const valid=usable(cached,source);
  if(!valid)discardDisplay(lookup);
  if(!source?.etag)return null;
  const tag='W/"web-v2-720-'+source.etag+'"';
  const headers={
    'content-type':'image/webp','cache-control':admin?'private, no-store':'private, no-cache, must-revalidate, no-transform',
    'x-content-type-options':'nosniff','etag':tag,'x-photo-profile':'720'
  };
  if(valid&&conditional&&conditional.split(',').some(v=>[tag,tag.slice(2),'*'].includes(v.trim())))
    return new Response(null,{status:304,headers});
  let photo=cached;
  if(!valid)photo=await resize(env,path,source,ctx);
  else if(req.method==='GET'&&!photo.body){
    photo=await env.MEDIA.get(keyFor(path),{onlyIf:{etagMatches:cached.etag}});
    if(!photo?.body||!usable(photo,source)){cancel(photo);return null;}
  }
  if(!photo)return null;
  headers['content-length']=String(photo.size);
  return new Response(req.method==='HEAD'?null:photo.body,{headers});
}
