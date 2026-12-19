import {validVideoPath,maxVideoBytes} from '../video.mjs';
import {prepareUploadedPhoto} from './web-photos.mjs';
import {validateJpeg} from '../backend/validation.mjs';
const chunk=8*1024*1024;
export const json=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
export const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export const photoPath=path=>/^[a-f\d-]{36}\/[\w.-]+\.jpe?g$/i.test(path) && !path.includes('..');
// Public listing visibility is checked by cloudRoute before entering this function.
const publicPhotoCacheControl = 'private, no-cache, must-revalidate, no-transform';
const matchesETag = (request, tag) => (request.headers.get('if-none-match') || '')
  .split(',').some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === tag.replace(/^W\//, ''));
export async function mediaResponse(request,bucket,key,video,{privateMedia=video,publicPhoto=false,ctx}={}) {
  const range=request.headers.get('range');
  const conditional=(publicPhoto || !privateMedia) && request.headers.has('if-none-match');
  const fullPhoto=!video && request.method==='GET' && !range && !conditional;
  let edge,cacheKey,hit;
  if(publicPhoto && fullPhoto && ctx?.waitUntil) {
    try {
      edge=globalThis.caches?.default;
      if(edge) {
        const cacheUrl=new URL(request.url);
        cacheUrl.search='';
        cacheUrl.searchParams.set('__pl_photo_cache','v1');
        cacheKey=new Request(cacheUrl,{method:'GET'});
        hit=await edge.match(cacheKey);
      }
    } catch { edge=undefined;hit=undefined; }
  }
  // Keep the existing fast cold-photo path: a single R2 GET provides both
  // metadata and body. On an edge hit, verify the current R2 object's ETag
  // before serving it, so replacements and removals never show stale bytes.
  const head=await (fullPhoto && !hit ? bucket.get(key) : bucket.head(key));
  if (!head) {
    if(hit)void hit.body?.cancel().catch(()=>{});
    return new Response(null,{status:404,headers:{'cache-control':'private, no-store'}});
  }
  const h=new Headers({'content-type':video?'video/mp4':'image/jpeg',
    'cache-control':publicPhoto?publicPhotoCacheControl:privateMedia?'private, no-store':'public, max-age=3600, no-transform',
    'x-content-type-options':'nosniff','accept-ranges':'bytes','etag':head.httpEtag});
  // Allow a browser to reuse the exact same bytes, but only after authorization and
  // the current object's ETag have been checked. Never cache admin previews.
  if ((publicPhoto || !privateMedia) && head.httpEtag && matchesETag(request,head.httpEtag)) {
    return new Response(null,{status:304,headers:h});
  }
  let start=0,end=head.size-1,status=200;
  if (range && (!request.headers.has('if-range')||request.headers.get('if-range')===head.httpEtag)) {
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);
    if (m && (m[1]||m[2])) {
      start=m[1]?Number(m[1]):Math.max(0,head.size-Number(m[2]));
      end=m[1]&&m[2]?Math.min(head.size-1,Number(m[2])):head.size-1;
      if (start>=head.size||end<start) { h.set('content-range','bytes */'+head.size);return new Response(null,{status:416,headers:h}); }
      status=206;h.set('content-range',`bytes ${start}-${end}/${head.size}`);
    }
  }
  h.set('content-length',String(end-start+1));
  if(request.method==='HEAD')return new Response(null,{status,headers:h});

  if(hit) {
    if(hit.status===200 && hit.headers.get('etag')===head.httpEtag) {
      h.set('x-photo-cache','HIT');
      return new Response(hit.body,{status:200,headers:h});
    }
    void hit.body?.cancel().catch(()=>{});
  }
  const object=fullPhoto && !hit ? head : await bucket.get(key,status===206?{range:{offset:start,length:end-start+1}}:{});
  if(!object)return new Response(null,{status:404,headers:{'cache-control':'private, no-store'}});
  const response=new Response(object.body,{status,headers:h});
  if(edge && cacheKey && head.size<=8*1024*1024 && head.httpEtag) {
    const copy=response.clone();
    const cacheHeaders=new Headers(h);
    cacheHeaders.set('cache-control','public, max-age=86400, no-transform');
    try { ctx.waitUntil(edge.put(cacheKey,new Response(copy.body,{status:200,headers:cacheHeaders})).catch(()=>{})); }
    catch { void copy.body?.cancel().catch(()=>{}); }
    response.headers.set('x-photo-cache','MISS');
  }
  return response;
}
export async function putPhoto(req,env,path,ctx) {
  const size=Number(req.headers.get('content-length'));
  if(!photoPath(path)||!req.body||!Number.isSafeInteger(size)||size<12)throw fail('Choose a valid JPEG photo.');
  if(size>100_000_000)throw fail('Cloudflare allows up to 100 MB per photo upload.',413);

  // Only inspect the bounded JPEG header, not the entire high-resolution body.
  const prefix=new Uint8Array(Math.min(size,1024*1024));
  const reader=req.clone().body.getReader();
  let offset=0,dimensions;
  try{
    while(offset<prefix.length){
      const {done,value}=await reader.read();
      if(done)break;
      const part=value.subarray(0,prefix.length-offset);
      prefix.set(part,offset);offset+=part.length;
    }
    dimensions=validateJpeg(prefix.subarray(0,offset),100_000_000,7680,4320);
  }catch(error){throw fail(error.message);}
  finally{void reader.cancel().catch(()=>{});reader.releaseLock();}

  // Use a fixed-length stream so R2 can accept the full upload without buffering it in Worker memory.
  const stream=new FixedLengthStream(size),controller=new AbortController();
  const pump=req.body.pipeTo(stream.writable,{signal:controller.signal});
  pump.catch(()=>{});
  try{
    const object=await env.MEDIA.put('images/'+path,stream.readable,{
      onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'image/jpeg'},
      customMetadata:{orientation:dimensions.height>dimensions.width?'portrait':'landscape'}
    });
    if(!object)throw fail('That photo already exists.',409);
    await pump;
    prepareUploadedPhoto(env,path,object,ctx);
    return json({ok:true});
  }finally{controller.abort();}
}
export async function upload(req,env,path) {
  if(!validVideoPath(path)) throw fail('Invalid video path.');
  const key='videos/'+path, {DB,MEDIA}=env;
  const state=()=>DB.prepare('SELECT * FROM video_uploads WHERE path=?').bind(path).first();
  if(req.method==='POST') {
    const {size}=await req.json();
    if(!Number.isSafeInteger(size)||size<1||size>maxVideoBytes)throw fail('Choose an MP4 up to 100 MB.',413);
    const existing=await MEDIA.head(key);
    if(existing){if(existing.size!==size)throw fail('A different video already exists.',409);return json({complete:true});}
    let s=await state();
    if(!s){
      const newUpload=await MEDIA.createMultipartUpload(key,{httpMetadata:{contentType:'video/mp4'}});
      try { await DB.prepare('INSERT INTO video_uploads(path,upload_id,bytes) VALUES(?,?,?)').bind(path,newUpload.uploadId,size).run(); }
      catch(error){await newUpload.abort();if(!await state())throw error;}
      s=await state();
    }
    if(s.bytes!==size)throw fail('Choose the original video to resume.',409);
    return json({uploadId:s.upload_id});
  }
  const s=await state();
  if(!s) {if(req.method==='PATCH' && await MEDIA.head(key))return json({complete:true});throw fail('Upload expired. Select the video again.',409);}
  const upload=MEDIA.resumeMultipartUpload(key,s.upload_id),total=Math.ceil(s.bytes/chunk);
  if(req.method==='PUT') {
    const n=Number(new URL(req.url).searchParams.get('part')),expected=n===total?s.bytes-(n-1)*chunk:chunk;
    if(!Number.isInteger(n)||n<1||n>total||Number(req.headers.get('content-length'))!==expected)throw fail('Invalid video part length.');
    const data=await req.arrayBuffer();
    if(data.byteLength!==expected)throw fail('Incomplete video part.');
    if(n===1 && new TextDecoder().decode(data.slice(4,8))!=='ftyp')throw fail('Choose an MP4 video.');
    return json(await upload.uploadPart(n,data));
  }
  if(req.method==='PATCH'){
    const {parts}=await req.json();
    if(!Array.isArray(parts)||parts.length!==total||parts.some((p,i)=>p?.partNumber!==i+1||typeof p.etag!=='string'))throw fail('Upload is incomplete.');
    await upload.complete(parts.map(({partNumber,etag})=>({partNumber,etag})));
    await DB.prepare('DELETE FROM video_uploads WHERE path=? AND upload_id=?').bind(path,s.upload_id).run();
    return json({complete:true});
  }
  throw fail('Method not allowed.',405);
}

