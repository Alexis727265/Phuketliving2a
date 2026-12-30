import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {adminRoute, cloudRoute} from '../cloudflare/api.mjs';
import {makeWorker} from '../worker.mjs';
import {createApi} from '../cloudflare/client.mjs';
import {validate} from '../cloudflare/listing.mjs';
import {validateVideoFile,maxVideoBytes} from '../video.mjs';

// Node's test environment substitutes a TransformStream for the Workers fixed-length stream.
globalThis.FixedLengthStream ??= class extends TransformStream {constructor(size){super();}};
function harness() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON;'+readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8'));
  const prepare = (sql, args=[]) => {
    const s=sqlite.prepare(sql);
    return {
      bind: (...values)=>prepare(sql,values),
      first: async ()=>s.get(...args) || null,
      all: async ()=>({results:s.all(...args)}),
      run: async ()=>({meta:{changes:s.run(...args).changes}}),
    };
  };
  const objects=new Map(), uploads=new Map(), metadata=new Map();
  function info(key,data) {return {key,size:data.length,httpEtag:'"test"',etag:key+'-etag',customMetadata:metadata.get(key)||{orientation:'landscape'}};}
  function multipart(key,uploadId) {
    return {
      uploadId,
      async uploadPart(partNumber,buffer) {
        const part={partNumber,etag:String(partNumber)};
        uploads.get(uploadId).set(partNumber,Buffer.from(buffer));
        return part;
      },
      async complete(parts) {
        const data=Buffer.concat(parts.map(({partNumber})=>uploads.get(uploadId).get(partNumber)));
        objects.set(key,data);
        uploads.delete(uploadId);
      },
      async abort() {uploads.delete(uploadId);},
    };
  }
  const env={
    DB:{prepare},
    IMAGES:{input(){return {transform(){return this;},async output({format}){return {response:()=>new Response('mock optimized WebP',{headers:{'content-type':format}})};}};}},
    MEDIA:{
      head:async key=>objects.has(key)?info(key,objects.get(key)):null,
      list:async ({prefix='',limit=1000,cursor})=>{
        // Small mock pages also exercise pagination with many photos.
        const keys=[...objects.keys()].filter(key=>key.startsWith(prefix)).sort();
        const start=Number(cursor||0),end=Math.min(start+Math.min(limit,10),keys.length);
        return {objects:keys.slice(start,end).map(key=>info(key,objects.get(key))),truncated:end<keys.length,cursor:String(end)};
      },
      get:async (key,{range}={})=>{const data=objects.get(key);return data?{...info(key,data),body:range?data.subarray(range.offset,range.offset+range.length):data}:null;},
      put:async (key,data,options={})=>{if(options.customMetadata)metadata.set(key,options.customMetadata);const bytes=data instanceof ReadableStream?Buffer.from(await new Response(data).arrayBuffer()):Buffer.from(data);objects.set(key,bytes);return info(key,bytes);},
      delete:async keys=>{for(const key of [keys].flat())objects.delete(key);},
      createMultipartUpload:async key=>{const id=randomUUID();uploads.set(id,new Map());return multipart(key,id);},
      resumeMultipartUpload:multipart,
    },
  };
  env.DB.batch=async statements=>{
    sqlite.exec('BEGIN');
    try {
      const results=[];
      for (const s of statements) results.push(s.columnCount ? await s.all() : await s.run());
      sqlite.exec('COMMIT');
      return results;
    } catch(error) {sqlite.exec('ROLLBACK');throw error;}
  };
  env.DB.prepare=function wrap(sql,...args){
    const make=(values)=>({...prepare(sql,values),columnCount:sqlite.prepare(sql).columns().length,bind:(...bound)=>make(bound)});
    return make(args);
  };
  const origin='https://stage.invalid';
  const identity={user_id:randomUUID()};
  const send=async (path, opts={})=>{
    const headers=new Headers(opts.headers);
    if(opts.body instanceof Blob)headers.set('content-length',String(opts.body.size));
    const req=new Request(origin+path,{...opts,headers});
    if(!path.startsWith('/studio/api/'))return cloudRoute(req,env);
    try {return await adminRoute(req,env,path.split('?')[0].slice(12),identity);}
    catch(error) {return Response.json({error:error.message},{status:error.status||500});}
  };
  return {env,objects,send};
}

test('Cloudflare storage upload accepts a 100 MB MP4, rejects one byte more and serves a byte range', async ()=>{
  const {env,objects,send}=harness();
  const api=createApi(send);
  const id=randomUUID(), path=id+'/'+randomUUID()+'.mp4';
  const source=Buffer.alloc(maxVideoBytes);
  source.write('ftypisom',4);
  const file=new File([source],'size-limit.mp4',{type:'video/mp4'});
  const tooLarge=new File([file,'x'],'over-limit.mp4',{type:'video/mp4'});
  await assert.rejects(validateVideoFile(tooLarge),/100 MB/);
  const rejected=await send('/studio/api/uploads/'+path,{method:'POST',body:JSON.stringify({size:maxVideoBytes+1}),headers:{'x-phuket-admin':'1'}});
  assert.equal(rejected.status,413);
  const progress=[];
  await api.uploadVideo(path,file,value=>progress.push(value));
  assert.equal(progress.at(-1),100);
  const video=objects.get('videos/'+path);
  assert.equal(video.length,maxVideoBytes);
  assert.deepEqual(video.subarray(0,12),source.subarray(0,12));
  const p={title:'Migration test listing',location:'Bang Tao',description:'A test property.',offer:'rent',property_type:'Villa',price_period:'month',status:'pending',price:10000,bedrooms:1,bathrooms:1,features:[],image_paths:[],video_path:path};
  const created=await api.create(id,p);
  await api.saveContact(id,{phone:'0123456789',name:'',email:''});
  assert.deepEqual((await api.contacts(id)).phone,'0123456789');
  assert.equal(await api.get(id),null);
  const url=await api.videoPreview(path);
  const preview=await send(url,{headers:{range:'bytes=4-11'}});
  assert.equal(preview.status,206);
  assert.equal(await preview.text(),'ftypisom');
  const missing=await send('/videos/'+path);
  assert.equal(missing.status,404);
  await api.setStatus(id,'published');
  assert.equal((await api.search({offer:'rent',areas:['Bang Tao']})).count,1);
  assert.equal((await api.search({beds:2})).count,0);
  const publicVideo=await send('/videos/'+path,{headers:{range:'bytes=-10'}});
  assert.equal(publicVideo.status,206);
  assert.equal(publicVideo.headers.get('content-range'),'bytes 99999990-99999999/100000000');
  await assert.rejects(api.save(id,p,'2000-01-01T00:00:00Z'),/listing has changed/i);
  assert.ok(created.updated_at);
  assert.deepEqual(await api.delete(id),{cleanupFailed:false});
  assert.equal(objects.has('videos/'+path),false);
  assert.equal(await api.contacts(id),null);
  const guest=await cloudRoute(new Request('https://stage.invalid/studio/api/messages'),env);
  assert.equal(guest.status,401);
});

test('Cloudflare accepts inquiries and blocks public property submissions and attachments', async ()=>{
  const {env,objects,send}=harness();
  const api=createApi(send);
  const form=fields=>{const value=new FormData();for(const [key,item] of Object.entries(fields))value.set(key,item);return value;};
  const inquiry={kind:'message',email:'qa@example.com',message:'Synthetic message.'};
  await assert.rejects(api.sendForm(form(inquiry)),/acknowledge the Privacy Policy/);
  const acknowledged={...inquiry,privacyAcknowledged:'yes'};
  await api.sendForm(form({...acknowledged,name:'Unneeded private name'}));
  const nativeMessage='界'.repeat(5000);
  const native=await send('/api/submit',{method:'POST',body:new URLSearchParams({...acknowledged,message:nativeMessage})});
  assert.equal(native.status,200);

  const photo=new File([Uint8Array.of(255,216,255,192,0,8,8,0,10,0,10,1,255,217)],'photo.jpg',{type:'image/jpeg'});
  const submission={...acknowledged,kind:'property',publishPermission:'yes',title:'Synthetic owner listing',offer:'rent',type:'Villa',location:'Rawai',price:'25000',description:'Synthetic owner property.'};
  const rejected=await send('/api/submit',{method:'POST',body:form({...submission,photos:photo})});
  assert.equal(rejected.status,403);
  await assert.rejects(api.sendForm(form(submission)),/public property submissions are closed/i);
  await assert.rejects(api.sendForm(form({...acknowledged,photos:photo})),/does not accept attachments/i);
  const oversized=await send('/api/submit',{method:'POST',body:form({...acknowledged,photos:new File(['a'.repeat(65536)],'large.jpg')})});
  assert.equal(oversized.status,413);
  assert.deepEqual(await api.all(),[]);
  assert.equal(objects.size,0);
  const messages=await api.messages();
  assert.deepEqual(messages.map(message=>message.message).sort(),[inquiry.message,nativeMessage].sort());
  for(const message of messages) {
    assert.equal(message.name,'Website inquiry');
    await api.deleteMessage(message.id);
  }
  assert.deepEqual(await api.messages(),[]);

  const id=randomUUID();
  const path=await api.upload(id,photo);
  const pending=await api.create(id,{title:'Admin listing',location:'Rawai',description:'Synthetic admin property.',offer:'rent',property_type:'Villa',price_period:'month',status:'pending',price:25000,bedrooms:1,bathrooms:1,features:[],image_paths:[path]});
  await api.saveContact(id,{email:'qa@example.com'});
  assert.equal(pending.status,'pending');
  const contact=await api.contacts(pending.id);
  assert.equal(contact.email,'qa@example.com');
  assert.equal(contact.phone,null);
  assert.equal(contact.name,null);
  assert.equal((await api.search({})).count,0);

  await api.save(pending.id,{...pending,image_paths:[path],details:{photo_alt:['Courtyard and pool']}});
  assert.equal((await send('/images/'+path)).status,404);
  const adminImage=await send('/studio/api/images/'+path);
  assert.equal(adminImage.status,200);
  assert.match(adminImage.headers.get('cache-control'),/private, no-store/);
  await api.setStatus(pending.id,'published');
  assert.deepEqual((await api.get(pending.id)).details.photo_alt,['Courtyard and pool']);
  const publicImage=await send('/images/'+path);
  assert.equal(publicImage.status,200);
  assert.match(publicImage.headers.get('cache-control'),/private, no-cache, must-revalidate, no-transform/);
  const validator = publicImage.headers.get('etag');
  assert.equal((await send('/images/'+path,{headers:{'if-none-match':validator}})).status,304);
  assert.equal((await send('/studio/api/images/'+path,{headers:{'if-none-match':validator}})).status,200);
  assert.equal(publicImage.headers.get('content-type'),'image/webp');
  assert.equal(await publicImage.text(),'mock optimized WebP');
  assert.equal((await send('/images/'+pending.id+'/unattached.jpg')).status,404);
  await api.setStatus(pending.id,'pending');
  assert.equal((await send('/images/'+path)).status,404);
  assert.equal((await send('/images/'+path,{headers:{'if-none-match':validator}})).status,404);
  const worker=makeWorker({'/index.html':readFileSync(new URL('../index.html',import.meta.url),'utf8')});
  const home=await worker.fetch(new Request('https://stage.invalid/'),env);
  const html=await home.text();
  assert.match(html,/Talk to us first/);
  assert.match(html,/id="contact-form"/);
  assert.doesNotMatch(html,/id="owner-(submit|dialog|form)"/);
  const empty=await worker.fetch(new Request('https://stage.invalid/api/submit',{method:'POST'}),env);
  assert.equal(empty.status,415);
  const blocked=await worker.fetch(new Request('https://stage.invalid/api/submit',{method:'POST'}),{...env,STAGING_READ_ONLY:'1'});
  assert.equal(blocked.status,503);
  const legacy=await worker.fetch(new Request('https://stage.invalid/?property='+pending.id),env);
  assert.equal(legacy.status,301);
  const sitemap=await worker.fetch(new Request('https://stage.invalid/sitemap.xml'),env);
  assert.equal(sitemap.status,200);
  const xml=await sitemap.text();
  for(const path of ['/privacy','/terms','/cookies','/refunds']) {
    assert.ok(xml.includes('<loc>https://stage.invalid'+path+'</loc>'));
  }
});

test('rental guides publish scoped listings and canonical URLs without client rendering', async () => {
  const {env, send} = harness();
  const api = createApi(send);
  const sample = {description:'A test property.', offer:'rent', property_type:'Condo', price_period:'month', status:'published', price:35000, bedrooms:1, bathrooms:1, features:[], image_paths:[]};
  const example = randomUUID();
  await api.create(example, {...sample, title:'Monthly condo & terrace', location:'Kata Noi'});
  await api.create(randomUUID(), {...sample, title:'Monthly Patong condo', location:'Patong', price:50000});
  await api.create(randomUUID(), {...sample, title:'Nightly Kata condo', location:'Kata', price_period:'day'});
  await api.create(randomUUID(), {...sample, title:'Unpublished Kata condo', location:'Kata', status:'pending'});

  const worker = makeWorker({'/index.html':readFileSync(new URL('../index.html', import.meta.url), 'utf8')});
  const origin = 'https://phuketliving.cc.cd';
  const get = (path, host = origin) => worker.fetch(new Request(host + path), env);
  const response = await get('/rentals/kata?utm_source=facebook');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes(`<link rel="canonical" href="${origin}/rentals/kata">`));
  assert.ok(html.includes(`href="/property/${example}"`));
  assert.match(html, /Monthly condo &amp; terrace/);
  assert.doesNotMatch(html, /Monthly Patong condo|Nightly Kata condo|Unpublished Kata condo/);
  assert.doesNotMatch(await (await get('/rentals/under-50000-thb')).text(), /Monthly Patong condo/);
  assert.match(await (await get('/rentals/karon')).text(), /currently no published listings/);
  assert.equal((await get('/rentals/unknown')).status, 404);
  assert.match(html, /href="\/rentals\/patong"/);
  const homepage = await (await get('/')).text();
  assert.doesNotMatch(homepage, /Browse Phuket rentals by area or budget|href="\/rentals\/kata"/);
  assert.match(homepage, /Browse all Phuket areas/);
  assert.match(homepage, /class="section collection-section"/);
  assert.equal(homepage.match(/Maksim Romashkin on Pexels/g)?.length, 1);
  assert.match(homepage, /<div id="hero-photo-credit"><p class="footer-photo-credit"><a href="\/phuket-coast-720\.webp">Homepage hero photo<\/a>[^<]*Maksim Romashkin on Pexels\.<\/p><\/div><\/footer>/);
  const listing = await get('/property/' + example);
  assert.equal(listing.status, 200);
  assert.doesNotMatch(await listing.text(), /Maksim Romashkin on Pexels/);
  assert.match(await (await get('/sitemap.xml')).text(), /<loc>https:\/\/phuketliving\.cc\.cd\/rentals\/kata<\/loc>/);

  const previousOrigin = 'https://phuketliving.aleroy953.workers.dev';
  const redirect = await get(`/?property=${example}&utm_source=facebook`, previousOrigin);
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('location'), `${origin}/property/${example}?utm_source=facebook`);
  const studio = await get('/admin', previousOrigin);
  assert.equal(studio.headers.get('location'), previousOrigin + '/studio');
});

test('search preserves punctuation in real listing references and UUIDs', async () => {
  const {send} = harness();
  const api = createApi(send);
  const id = randomUUID();
  await api.create(id, {
    title:'Pool villa at Layan', description:'REF: LAYAN-VILLA-ORIOLE-6BR-69.9M\nAn infinity pool villa.',
    location:'Layan', offer:'rent', property_type:'Villa', price_period:'month', status:'published',
    price:425000, bedrooms:6, bathrooms:6, features:[], image_paths:[],
  });
  for (const q of [' layan-villa-oriole-6br-69.9m ', id, 'pool villa']) {
    const result = await api.search({q});
    assert.equal(result.count, 1);
    assert.equal(result.rows[0].id, id);
  }
  assert.equal((await api.search({q:'69.8M'})).count, 0);
});

test('an unavailable listing keeps its message and return link on a 404 page', async () => {
  const {env} = harness();
  const worker = makeWorker({'/index.html':readFileSync(new URL('../index.html', import.meta.url), 'utf8')});
  const response = await worker.fetch(new Request('https://phuketliving.cc.cd/property/' + randomUUID()), env);
  assert.equal(response.status, 404);
  const html = await response.text();
  assert.match(html, /id="server-content" class="detail-wrap" data-unavailable/);
  assert.match(html, /This property is unavailable\./);
  assert.match(html, /href="\/#explore">Explore properties<\/a>/);
  assert.match(html, /id="home-page" hidden/);
});

test('apartment collection includes both types, studio excludes land and exact filters still work', async () => {
  const {send, env} = harness();
  const api = createApi(send);
  const sample = {title:'Test residence', location:'Bang Tao', offer:'rent', price_period:'month',
    description:'Sample', price:22000, status:'published', bedrooms:1, bathrooms:1, features:[], image_paths:[]};
  const id = randomUUID();
  await api.create(id, {...sample,property_type:'Apartment'});
  await api.create(randomUUID(), {...sample,property_type:'Condo',bedrooms:0});
  await api.create(randomUUID(), {...sample,property_type:'Land',bedrooms:0,bathrooms:0});
  await api.create(randomUUID(), {...sample,property_type:'Apartment',status:'pending'});
  assert.equal((await api.search({type:'Condo or Apartment'})).count,2);
  assert.equal((await api.search({type:'Condo'})).count,1);
  assert.equal((await api.search({type:'Apartment'})).count,1);
  assert.deepEqual((await api.search({beds:'0'})).rows.map(p=>p.property_type),['Condo']);
  assert.equal((await api.search({beds:0,type:'Land'})).count,0);
  assert.equal((await api.search({q:id.toUpperCase()})).rows[0].id,id);
  const worker = makeWorker({'/index.html':readFileSync(new URL('../index.html',import.meta.url),'utf8')});
  const response = await worker.fetch(new Request('https://stage.invalid/property/'+id.toUpperCase()),env);
  assert.equal(response.status,200);
  assert.match(await response.text(), /1 bedroom · 1 bathroom<\/p>/);
});

test('saved results stay scoped to the selected IDs, including an empty list', async () => {
  const api = createApi(harness().send);
  const id=randomUUID();
  const sample={title:'Sample',location:'Kata',description:'Test',offer:'rent',property_type:'Condo',
    price_period:'month',status:'published',price:45000,bedrooms:1,bathrooms:1,features:[],image_paths:[]};
  await api.create(id,sample);
  await api.create(randomUUID(),sample);
  assert.equal((await api.search({ids:[]})).count,0);
  assert.deepEqual((await api.search({ids:[id]})).rows.map(p=>p.id),[id]);
  await api.saveContact(id,{phone:'0123456789'});
  await api.saveContact(id,{name:'',email:'',phone:''});
  assert.equal((await api.contacts(id)).phone,null);
});

test('unexpected success pages do not count as sent inquiries or saved admin edits', async () => {
  const html = createApi(async()=>new Response('<html>Sign in</html>'));
  await assert.rejects(html.sendForm(new FormData()),/unexpected response/);
  const empty = createApi(async()=>Response.json({}));
  await assert.rejects(empty.sendForm(new FormData()),/could not be confirmed/);
  const expired = createApi(async()=>new Response('Sign in',{status:401}));
  await assert.rejects(expired.saveContact(randomUUID(),{name:'Sample'}),/expired/);
});

test('room labels, land cards and corrupted local favorites', async () => {
  const {roomLabels} = await import('../cloudflare/listing.mjs');
  assert.deepEqual(roomLabels({property_type:'Land',bedrooms:0,bathrooms:0}),[]);
  assert.deepEqual(roomLabels({property_type:'Condo',bedrooms:0,bathrooms:1}),['Studio','1 bathroom']);
  assert.deepEqual(roomLabels({property_type:'House',bedrooms:2,bathrooms:1}),['2 bedrooms','1 bathroom']);
  const {readFavorites} = await import('../ui.mjs');
  const id=randomUUID();
  const original = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  try {
    let value = '{}';
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>value}});
    assert.deepEqual(readFavorites(),[]);
    value=JSON.stringify([null,123,'bad',id.toUpperCase()]);
    assert.deepEqual(readFavorites(),[id]);
  } finally {
    if (original) Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  }
});

const privacyChoices = readFileSync(new URL('../privacy-choices.mjs', import.meta.url), 'utf8');

function runAnalytics(location, storage, choices = null) {
  const appended = [];
  const events = new Map();
  let reloads = 0;
  runInNewContext(privacyChoices, {
    document: {
      querySelector: () => choices,
      createElement: () => ({dataset: {}}),
      head: {append: element => appended.push(element)},
    },
    localStorage: storage,
    location: {hostname: 'phuketliving.cc.cd', pathname: '/', search: '', reload: () => reloads++, ...location},
    window: {addEventListener: (name, listener) => events.set(name, listener)},
  });
  return {appended, events, reloads: () => reloads};
}

test('optional analytics requires a recent opt-in and is limited to clean public URLs', () => {
  const key = 'phuket-living-analytics-v2';
  const now = Date.now();
  const allow = {value: 'allow', savedAt: now - 1000};
  const expired = {...allow, savedAt: now - 181 * 86400000};
  for (const value of [null, 'allowed', expired, {...allow, value: 'deny'}, {...allow, savedAt: String(now)}]) {
    const storage = {getItem: name => name === key ? JSON.stringify(value) : 'allowed'};
    assert.equal(runAnalytics({}, storage).appended.length, 0);
  }
  assert.equal(runAnalytics({}, {getItem: () => { throw Error('Blocked'); }}).appended.length, 0);

  let preference = allow;
  const storage = {getItem: () => JSON.stringify(preference)};
  for (const location of [
    {pathname: '/cookies'}, {pathname: '/studio'}, {pathname: '/property/missing'},
    {search: '?area=Rawai'}, {hostname: 'preview.invalid'},
  ]) {
    assert.equal(runAnalytics(location, storage).appended.length, 0);
  }

  const page = runAnalytics({pathname: '/property/' + randomUUID()}, storage);
  assert.equal(page.appended.length, 1);
  assert.equal(page.appended[0].src, 'https://static.cloudflareinsights.com/beacon.min.js');
  assert.equal(JSON.parse(page.appended[0].dataset.cfBeacon).spa, false);
  preference = {value: 'deny', savedAt: now};
  page.events.get('storage')({key});
  assert.equal(page.reloads(), 1);
});

test('cookie settings save and show both choices without measuring the settings page', () => {
  let stored;
  const storage = {
    getItem: () => stored,
    setItem: (_key, value) => { stored = value; },
  };
  const english = {};
  const thai = {};
  const buttons = ['deny', 'allow'].map(value => ({
    dataset: {analytics: value},
    setAttribute(name, state) { this[name] = state; },
    addEventListener(_event, handler) { this.click = handler; },
  }));
  const choices = {
    querySelector: selector => selector.includes('"en"') ? english : thai,
    querySelectorAll: () => buttons,
  };
  const page = runAnalytics({pathname: '/cookies'}, storage, choices);
  assert.equal(buttons[0]['aria-pressed'], 'true');
  buttons[1].click();
  assert.equal(buttons[1]['aria-pressed'], 'true');
  assert.equal(JSON.parse(stored).value, 'allow');
  assert.match(english.textContent, /is on/);
  assert.equal(page.appended.length, 0);
  buttons[0].click();
  assert.equal(buttons[0]['aria-pressed'], 'true');
  assert.equal(JSON.parse(stored).value, 'deny');
  assert.match(english.textContent, /is off/);
});

test('website enquiries can be read beyond the old 100-row inbox limit', async () => {
  const {env, send} = harness();
  const api = createApi(send);
  const createdAt = '2026-12-12T00:00:00.000Z';
  const ids = Array.from({length: 101}, () => randomUUID()).sort().reverse();
  const insert = env.DB.prepare('INSERT INTO pl2_messages (id,name,email,message,created_at) VALUES (?,?,?,?,?)');
  await env.DB.batch(ids.map(id => insert.bind(id, 'Website inquiry', 'example@example.invalid', id, createdAt)));

  assert.equal((await api.messages()).length, 100);
  const seen = [];
  for (let page = 1; page <= 5; page++) {
    const result = await api.messagePage(page);
    assert.equal(result.total, 101);
    assert.equal(result.page, page);
    assert.equal(result.pageSize, 25);
    seen.push(...result.messages.map(entry => entry.id));
  }
  assert.deepEqual(seen, ids);
  const protectedResponse = await cloudRoute(new Request('https://stage.invalid/studio/api/messages?page=5'), env);
  assert.equal(protectedResponse.status, 401);
  await assert.rejects(api.messagePage(0), /Choose a valid inquiry page/);

  await api.deleteMessage(ids.at(-1));
  const last = await api.messagePage(5);
  assert.equal(last.total, 100);
  assert.deepEqual(last.messages, []);
  assert.equal((await api.messagePage(4)).messages.length, 25);
});

test('admin photo uploads accept 8K and exceed the old 3 MB ceiling', async()=>{
  const {objects,send}=harness();
  const path=randomUUID()+'/'+randomUUID()+'.jpg';
  const jpeg=(width,height,length=13)=>{
    const bytes=new Uint8Array(length);
    bytes.set([255,216,255,192,0,8,8,height>>8,height&255,width>>8,width&255,1]);
    bytes[12]=217;
    return bytes;
  };
  const headers={'x-phuket-admin':'1','content-type':'image/jpeg'};
  const upload=bytes=>send('/studio/api/images/'+path,{method:'PUT',headers,body:new Blob([bytes],{type:'image/jpeg'})});
  const photo=jpeg(7680,4320,4_000_000);
  assert.equal((await upload(photo)).status,200);
  assert.equal(objects.get('images/'+path).length,photo.length);
  assert.equal((await upload(jpeg(7681,4320))).status,400);
  assert.equal((await upload(jpeg(7680,4321))).status,400);
  assert.equal((await upload(jpeg(4320,7680))).status,200);
  const tooLarge=await send('/studio/api/images/'+path,{method:'PUT',headers:{...headers,'content-length':'100000001'},body:'x'});
  assert.equal(tooLarge.status,413);
});


test('static artwork is unchanged and conditionally cached; executable code revalidates', async () => {
  const texture=new Uint8Array([1,2,3,4,255]);
  const worker=makeWorker({'/phuket-map-textures.bin':texture,'/main.mjs':'export const value = 1;'});
  const url='https://stage.invalid/phuket-map-textures.bin';
  const first=await worker.fetch(new Request(url),{});
  assert.equal(first.status,200);
  assert.match(first.headers.get('cache-control'),/max-age=900.*no-transform/);
  assert.deepEqual(new Uint8Array(await first.arrayBuffer()),texture);
  const again=await worker.fetch(new Request(url,{headers:{'if-none-match':first.headers.get('etag')}}),{});
  assert.equal(again.status,304);
  assert.equal((await again.arrayBuffer()).byteLength,0);
  const script=await worker.fetch(new Request('https://stage.invalid/main.mjs'),{});
  assert.match(script.headers.get('cache-control'),/max-age=0, must-revalidate/);
  assert.equal(await script.text(),'export const value = 1;');
});

test('public listing images reuse compressed derivatives but never expose a private original', async ()=>{
  const {env,objects}=harness();
  const id=randomUUID(),path=id+'/'+randomUUID()+'.jpg',url='https://stage.invalid/images/'+path;
  objects.set('images/'+path,Buffer.alloc(2_000_000,42));
  await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,image_paths) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(id,'Photo cache test','Rawai','Test','rent','Villa',30000,'month','published',JSON.stringify([path])).run();
  const first=await cloudRoute(new Request(url),env);
  assert.equal(first.headers.get('content-type'),'image/webp');
  assert.equal(await first.text(),'mock optimized WebP');
  env.IMAGES.input=()=>{throw Error('Unavailable');};
  const again=await cloudRoute(new Request(url+'?web=1080'),env);
  assert.equal(await again.text(),'mock optimized WebP');
  assert.equal(again.headers.get('etag'),first.headers.get('etag'));
  objects.delete('display/v2/720/'+path+'.webp');
  assert.equal((await cloudRoute(new Request(url),env)).status,503);
  await env.DB.prepare("UPDATE pl2_properties SET status='pending' WHERE id=?").bind(id).run();
  assert.equal((await cloudRoute(new Request(url),env)).status,404);
});


test('one catalogue bootstrap returns public facets, featured listings and equivalent default search',async()=>{
  const {env,send}=harness();
  for(const [title,status,featured] of [['First','published',0],['Featured','published',1],['Private','pending',1]]){
    await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,featured,details) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .bind(randomUUID(),title,'Rawai','Test','rent','Villa',30000,'month',status,featured,JSON.stringify({land_sqm:100,max_guests:2,other_terms:'irrelevant'})).run();
  }
  const result=await (await send('/api/catalogue')).json();
  assert.equal(result.facets.length,2);
  assert.equal(result.facets[0].details.land_sqm,100);
  assert.equal(result.facets[0].details.other_terms,undefined);
  assert.equal(result.highlights[0].title,'Featured');
  const defaults=await (await send('/api/search',{method:'POST',body:'{}'})).json();
  assert.deepEqual(result.firstPage,defaults);
  assert.ok(!JSON.stringify(result).includes('Private'));
});

test('version-matched executable assets are immutable, stale versions revalidate, gzip preserves bytes',async()=>{
  const {createHash}=await import('node:crypto');
  const {gzipSync,gunzipSync}=await import('node:zlib');
  const js='export const test = "hello";';
  const version=createHash('sha256').update(js).digest('hex').slice(0,16);
  const worker=makeWorker({'/main.bundle.mjs':js,'gzip:/main.bundle.mjs':gzipSync(js)});
  const url='https://stage.invalid/main.bundle.mjs';
  const response=await worker.fetch(new Request(url+'?v='+version,{headers:{'accept-encoding':'gzip'}}),{});
  assert.match(response.headers.get('cache-control'),/immutable/);
  assert.equal(response.headers.get('content-encoding'),'gzip');
  assert.equal(gunzipSync(Buffer.from(await response.arrayBuffer())).toString(),js);
  const stale=await worker.fetch(new Request(url+'?v=old'),{});
  assert.match(stale.headers.get('cache-control'),/max-age=0/);
  assert.equal(await stale.text(),js);
});

test('bilingual policy notices agree on the brand, identity, contact and manual review',()=>{
  const policy = name=>readFileSync(new URL('../'+name+'.html',import.meta.url),'utf8');
  for (const page of ['privacy','terms','cookies','refunds']) {
    const html=policy(page);
    assert.match(html,/id="thai" lang="th"/);
    assert.equal(html.match(/datetime="2026-12-19"/g).length,2);
  }
  const privacy=policy('privacy');
  assert.equal(privacy.match(/Vera Leroy/g).length,2);
  assert.match(privacy,/90 days after the last contact/);
  assert.match(privacy,/90 วันหลังติดต่อกันครั้งล่าสุด/);
  assert.match(privacy,/<strong>Operating location<\/strong><br>Pa Klok, Thalang, Phuket 83110, Thailand<\/p>/);
  assert.match(privacy,/<strong>พื้นที่ดำเนินงาน<\/strong><br>ตำบลป่าคลอก อำเภอถลาง จังหวัดภูเก็ต 83110 ประเทศไทย<\/p>/);
  assert.doesNotMatch(privacy,/Supabase/);
  assert.match(policy('terms'),/independent real estate agent/);
  assert.match(policy('terms'),/ไม่ได้จดทะเบียนจัดตั้งเป็นบริษัท/);
  assert.match(policy('index'),/id="contact-notice">[^<>]*Vera Leroy/);
});

test('expired analytics credentials are removed on use and the beacon remains off',()=>{
  let removed;
  const page=runAnalytics({},{
    getItem:()=>JSON.stringify({value:'allow',savedAt:Date.now()-181*86400000}),
    removeItem:key=>{removed=key;}
  });
  assert.equal(removed,'phuket-living-analytics-v2');
  assert.equal(page.appended.length,0);
});

test('private notes stay out of catalogue, search, listing and initial HTML',async()=>{
  const {env,send}=harness();
  const id=randomUUID();
  await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,details) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .bind(id,'Villa','Kata','Beach','rent','Villa',30000,'month','published',JSON.stringify({owner_email:'private@example.invalid',internal_note:'internal only',furnishing:'Furnished'})).run();
  const worker=makeWorker({'/index.html':readFileSync(new URL('../index.html',import.meta.url),'utf8')});
  for(const reply of [await send('/api/catalogue'),await send('/api/facets'),await send('/api/highlights'),await send('/api/search',{method:'POST',body:'{}'}),await send('/api/properties/'+id),await worker.fetch(new Request('https://stage.invalid/property/'+id),env)]){
    assert.equal(reply.status,200);
    const body=await reply.text();
    assert.match(body,/Furnished/);
    assert.doesNotMatch(body,/private@example|internal only/);
  }
  assert.match(await (await send('/studio/api/properties/'+id)).text(),/private@example/);
});

test('cards, rental guides and preloaded covers use the same 720p URL on every connection',async()=>{
  const {webImage,fullscreenImage}=await import('../cloudflare/client.mjs');
  const {discoveryPhoto}=await import('../discovery.mjs');
  const {card}=await import('../ui.mjs');
  const {env}=harness();
  const id=randomUUID(),path=id+'/one.jpg', url='/images/'+path+'?web=720';
  const listing={id,title:'Beach villa',location:'Kata',property_type:'Villa',offer:'rent',
    bedrooms:2,bathrooms:2,description:'Villa by the beach',image_paths:[path],price:35000,price_period:'month'};
  assert.equal(webImage(''), '');
  assert.equal(fullscreenImage(''), '');
  assert.equal(fullscreenImage(path),url);
  for (const connection of [undefined,{downlink:1,rtt:250},{downlink:5,rtt:80},{downlink:80,rtt:10}])
    assert.equal(webImage(path,connection),url);
  assert.ok(discoveryPhoto('villas').endsWith('?web=720'));
  assert.ok(card(listing,{deferPhoto:true}).includes('data-src="'+url+'"'));
  await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,image_paths) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .bind(id,'Villa','Kata','Beach','rent','Villa',30000,'month','published',JSON.stringify([path])).run();
  const worker=makeWorker({'/index.html':readFileSync(new URL('../index.html',import.meta.url),'utf8')});
  const get=path=>worker.fetch(new Request('https://stage.invalid'+path),env);
  const detail=await get('/property/'+id), html=await detail.text();
  assert.ok(detail.headers.get('link').includes('<https://stage.invalid'+url+'>'));
  assert.ok(html.includes('src="https://stage.invalid'+url+'"'));
  assert.doesNotMatch(html, /as="image" href="\/phuket-coast-|\?web=1|[&?]kb=/);
  assert.ok((await (await get('/rentals')).text()).includes('src="https://stage.invalid'+url+'"'));
  const home=await get('/');
  assert.match(home.headers.get('link'),/phuket-coast-720\.webp/);
  assert.match(await home.text(),/hero-photo-element" src="\/phuket-coast-720\.webp"/);
});

test('default to 720p, validate originals, deny drafts and retain the admin upload',async()=>{
  const {env,objects,send}=harness();
  const id=randomUUID(),path=id+'/one.jpg', url='/images/'+path+'?web=720';
  const jpeg=Buffer.from([255,216,255,192,0,8,8,18,192,15,0,1,255,217]);
  const key='images/'+path, small='display/v2/720/'+path+'.webp', large='display/v1/1080/'+path+'.webp';
  objects.set(key,jpeg);
  objects.set(large,Buffer.from('old large copy'));
  const get=env.MEDIA.get,head=env.MEDIA.head,put=env.MEDIA.put;
  const meta=new Map(), reads=[];
  let revision='original';
  env.MEDIA.head=async key=>{const item=await head(key);return item&&{...item,etag:key+revision,customMetadata:meta.get(key)};};
  env.MEDIA.get=async(key,opts)=>{
    reads.push(key);
    const obj=await get(key,opts);
    if(!obj)return null;
    return {...obj,...await env.MEDIA.head(key),arrayBuffer:async()=>obj.body,body:new Blob([obj.body]).stream()};
  };
  env.MEDIA.put=async(key,body,opts)=>{meta.set(key,opts.customMetadata);return put(key,body);};
  const sizes=[];
  env.IMAGES={input(){return {transform(options){sizes.push(options);return this;},async output({format,quality}){
    assert.equal(quality,72);
    return {response:()=>new Response(new Uint8Array(42000),{headers:{'content-type':format}})};
  }}}};
  await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,image_paths) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .bind(id,'Villa','Kata','Beach','rent','Villa',30000,'month','published',JSON.stringify([path])).run();
  const first=await send(url);
  assert.equal(first.headers.get('content-type'),'image/webp');
  assert.equal(first.headers.get('x-photo-profile'),'720');
  assert.equal((await first.arrayBuffer()).byteLength,42000);
  reads.length=0;
  const suffixes=['?web=720','?web=1080','?web=1','?web=1&kb=10','?web=1&kb=180','?web=2160',''];
  for (const suffix of suffixes) {
    const cached=await send('/images/'+path+suffix);
    assert.equal(cached.headers.get('x-photo-profile'),'720');
    assert.equal((await cached.arrayBuffer()).byteLength,42000);
  }
  assert.deepEqual(sizes,[{fit:'scale-down',width:720,height:1280}]);
  assert.deepEqual(reads,Array(suffixes.length).fill(small));
  const cond={headers:{'if-none-match':first.headers.get('etag')}};
  assert.equal((await send(url,cond)).status,304);
  const headRes=await send(url,{method:'HEAD'});
  assert.equal(headRes.headers.get('content-length'),'42000');
  assert.equal(headRes.body,null);
  assert.equal(reads.length,suffixes.length);
  const old=await send(url,{headers:{'if-none-match':'W/"web-v1-1080-old"'}});
  assert.equal(old.status,200);
  assert.equal((await old.arrayBuffer()).byteLength,42000);
  const adminUrl='/studio/api/images/'+path+'?web=720';
  const thumbnail=await send(adminUrl,cond);
  assert.equal(thumbnail.status,200);
  assert.equal(thumbnail.headers.get('cache-control'),'private, no-store');
  assert.equal(thumbnail.headers.get('x-photo-profile'),'720');
  assert.equal((await cloudRoute(new Request('https://stage.invalid'+adminUrl),env)).status,401);
  assert.deepEqual(Buffer.from(await (await send('/studio/api/images/'+path)).arrayBuffer()),jpeg);
  await env.DB.prepare("UPDATE pl2_properties SET status='pending' WHERE id=?").bind(id).run();
  assert.equal((await send(url,cond)).status,404);
  assert.equal((await send(url)).status,404);
  await env.DB.prepare("UPDATE pl2_properties SET status='published' WHERE id=?").bind(id).run();
  revision='replacement';
  meta.set(key,{orientation:'landscape'});
  reads.length=0;
  const changed=await send(url,cond);
  assert.equal(changed.status,200);
  assert.notEqual(changed.headers.get('etag'),first.headers.get('etag'));
  assert.deepEqual(reads,['display/v1/720/'+path+'.webp',key]);
  assert.deepEqual(sizes[1],{fit:'scale-down',width:1280,height:720});
  // Cached copies keep working if the Images service becomes unavailable.
  env.IMAGES.input=()=>{throw Error('Unavailable');};
  assert.equal((await send(url)).headers.get('x-photo-profile'),'720');
  meta.clear();
  assert.equal((await send(url)).status,503);
  const result=await send('/studio/api/properties/'+id,{method:'DELETE',headers:{'x-phuket-admin':'1'}});
  assert.equal(result.status,200);
  assert.equal(objects.size,0);
});

test('large WebP photos are recompressed to around 70 KB; every URL shares one cached copy',async()=>{
  const {env,objects,send}=harness();
  const id=randomUUID(),path=id+'/cover.jpg',original='images/'+path;
  const url='/images/'+path,small=url+'?web=720',full=url+'?web=1080';
  const key='display/v2/720/'+path+'.webp';
  await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,image_paths) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .bind(id,'Villa','Kata','Beach','rent','Villa',30000,'month','published',JSON.stringify([path])).run();
  objects.set(original,Buffer.alloc(2_000_000,42));
  const transforms=[];
  env.IMAGES={input(){return {transform(rect){this.rect=rect;return this;},async output(opts){
    transforms.push({...this.rect,...opts});
    return {response:()=>new Response(new Uint8Array(opts.quality===72?180_000:69_500),{headers:{'content-type':opts.format}})};
  }}}};
  const first=await send(small);
  assert.equal(first.status,200);
  assert.equal(first.headers.get('x-photo-profile'),'720');
  assert.equal((await first.arrayBuffer()).byteLength,69_500);
  assert.deepEqual(transforms[0],{width:1280,height:720,fit:'scale-down',quality:72,format:'image/webp'});
  assert.ok(transforms[1].quality<72);
  assert.equal(objects.get(key).length,69_500);
  assert.equal(objects.get(original).length,2_000_000);
  const second=await send(full);
  assert.equal(second.headers.get('etag'),first.headers.get('etag'));
  assert.equal((await second.arrayBuffer()).byteLength,69_500);
  assert.equal(transforms.length,2);
  assert.equal((await send(full,{headers:{'if-none-match':first.headers.get('etag')}})).status,304);
  assert.equal((await send(full,{method:'HEAD'})).headers.get('content-length'),'69500');
  await env.DB.prepare("UPDATE pl2_properties SET status='pending' WHERE id=?").bind(id).run();
  assert.equal((await send(full)).status,404);
});

test('a valid old 720p WebP is promoted without another Images transformation',async()=>{
  const {env,objects,send}=harness();
  const id=randomUUID(),path=id+'/cover.jpg',original='images/'+path;
  objects.set(original,Buffer.alloc(2_000_000));
  await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,image_paths) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .bind(id,'Villa','Kata','Beach','rent','Villa',30000,'month','published',JSON.stringify([path])).run();
  await env.MEDIA.put('display/v1/720/'+path+'.webp',new Uint8Array(70_000),{customMetadata:{source:(await env.MEDIA.head(original)).etag}});
  env.IMAGES.input=()=>{throw Error('Should not transform');};
  const photo=await send('/images/'+path+'?web=1080');
  assert.equal(photo.status,200);
  assert.equal((await photo.arrayBuffer()).byteLength,70_000);
  assert.equal(objects.get('display/v2/720/'+path+'.webp').length,70_000);
});


test('Brotli and gzip use the same static bytes, respect q=0 and never replace a staging page',async()=>{
  const {brotliCompressSync,brotliDecompressSync,gzipSync,gunzipSync}=await import('node:zlib');
  const js='export const value = 42;';
  const worker=makeWorker({'/index.html':'<html><head></head></html>', '/main.bundle.mjs':js,
    'br:/main.bundle.mjs':brotliCompressSync(js),'gzip:/main.bundle.mjs':gzipSync(js),
    'br:/':brotliCompressSync('production page')});
  const get=(p,encoding,env={})=>worker.fetch(new Request('https://phuketliving.cc.cd'+p,{headers:{'accept-encoding':encoding}}),env);
  for(const [accept,coding] of [['gzip, br','br'],['br;q=0,gzip','gzip'],['br;q=0.2, gzip;q=0.8','gzip'],['gzip;q=0,br;q=0',null]]) {
    const r=await get('/main.bundle.mjs',accept);
    assert.equal(r.headers.get('content-encoding'),coding);
    assert.match(r.headers.get('vary'),/Accept-Encoding/);
    const bytes=Buffer.from(await r.arrayBuffer());
    assert.equal((coding==='br'?brotliDecompressSync(bytes):coding==='gzip'?gunzipSync(bytes):bytes).toString(),js);
  }
  const home=await get('/','br');
  assert.equal(brotliDecompressSync(Buffer.from(await home.arrayBuffer())).toString(),'production page');
  const stage=await get('/','br',{STAGING_READ_ONLY:'1'});
  assert.match(stage.headers.get('x-robots-tag'),/noindex/);
  assert.equal(stage.headers.get('content-encoding'),null);
  assert.doesNotMatch(await stage.text(),/production page/);
});

test('upload prepares one private 720p copy in the background without publishing a draft',async()=>{
  const {env,objects,send}=harness();
  const path=randomUUID()+'/'+randomUUID()+'.jpg';
  const jpeg=Buffer.from([255,216,255,192,0,8,8,18,192,15,0,1,255,217]);
  const jobs=[], sizes=[], put=env.MEDIA.put;
  env.MEDIA.put=async(key,data,options)=>{
    const saved=await put(key,data);
    return {...saved,etag:'source-id',customMetadata:options.customMetadata};
  };
  env.IMAGES={input(){return {transform(options){sizes.push(options);return this;},async output({format}){
    return {response:()=>new Response('display',{headers:{'content-type':format}})};
  }}}};
  const req=new Request('https://stage.invalid/studio/api/images/'+path,{method:'PUT',body:jpeg,
    headers:{'x-phuket-admin':'1','content-length':String(jpeg.length)}});
  const res=await adminRoute(req,env,'images/'+path,{user_id:randomUUID()},{waitUntil:job=>jobs.push(job)});
  assert.equal(res.status,200);
  assert.equal(jobs.length,1);
  await Promise.all(jobs);
  assert.deepEqual(sizes,[{fit:'scale-down',width:720,height:1280}]);
  assert.deepEqual(objects.get('images/'+path),jpeg);
  assert.equal(objects.get('display/v2/720/'+path+'.webp').toString(),'display');
  assert.equal(objects.size,2);
  assert.equal((await send('/images/'+path+'?web=720')).status,404);
});

test('catalogue returns three newest highlights when no published home is featured',async()=>{
  const {env,send}=harness();
  for(let i=1;i<=14;i++){
    await env.DB.prepare("INSERT INTO pl2_properties(id,title,location,description,offer,property_type,price,price_period,status,featured,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .bind(randomUUID(),'Home '+i,'Kata','Beach','rent','Villa',35000,'month','published',0,'2026-12-'+String(i).padStart(2,'0')).run();
  }
  const result=await (await send('/api/catalogue')).json();
  assert.equal(result.firstPage.count,14);
  assert.equal(result.firstPage.rows.length,12);
  assert.deepEqual(result.highlights,result.firstPage.rows.slice(0,3));
  assert.equal(result.highlights[0].title,'Home 14');
});

test('public photo lookups overlap but cannot respond or transform on denied or failed checks',async()=>{
  const path=randomUUID()+'/test.jpg',url='https://stage.invalid/images/'+path+'?web=720';
  for(const state of ['published','pending','error']){
    const {env}=harness();
    const permission=Promise.withResolvers(), lookup=Promise.withResolvers();
    let discarded=false,returned=false,transformed=false;
    env.DB.prepare=()=>({bind:()=>({first:()=>permission.promise})});
    env.MEDIA.head=async()=>({etag:'test'});
    env.MEDIA.get=async()=>{
      lookup.resolve();
      const body=new ReadableStream({start(c){c.enqueue(new Uint8Array([42]));},cancel(){discarded=true;}});
      return {customMetadata:{source:'test'},body,size:1};
    };
    env.IMAGES={input(){transformed=true;}};
    const response=cloudRoute(new Request(url),env).then(res=>{returned=true;return res;});
    await lookup.promise;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(returned,false);
    if(state==='error')permission.reject(new Error('D1 unavailable'));
    else permission.resolve(state==='published'?{ok:1}:null);
    const res=await response;
    assert.equal(res.status,{published:200,pending:404,error:500}[state]);
    assert.equal(discarded,state!=='published');
    assert.equal(transformed,false);
    if(state==='published') {
      assert.equal(res.headers.get('x-photo-profile'),'720');
      await res.body.cancel();
    }else{
      assert.equal(res.headers.has('x-photo-profile'),false);
      assert.equal(res.headers.has('etag'),false);
      assert.doesNotMatch(await res.text(),/D1 unavailable/);
    }
  }
});


test('admin gallery supports more than ten photos, while guest writes and invalid media remain blocked', async ()=>{
  const {env,objects,send}=harness(),api=createApi(send);
  const id=randomUUID();
  const paths=Array.from({length:52},()=>id+'/'+randomUUID()+'.jpg');
  const row={title:'Large admin gallery',location:'Rawai',description:'Synthetic listing.',offer:'rent',property_type:'Villa',price_period:'month',status:'published',price:25000,bedrooms:1,bathrooms:1,features:[],image_paths:paths,details:{photo_alt:paths.map((_,i)=>'Photo '+(i+1))}};
  for(const path of paths)objects.set('images/'+path,Buffer.from('synthetic'));
  assert.throws(()=>validate(row,id),/Maximum 10/);
  const guest=await cloudRoute(new Request('https://stage.invalid/studio/api/properties/'+id,{method:'POST',headers:{'x-phuket-admin':'1','content-type':'application/json'},body:JSON.stringify({row})}),env);
  assert.equal(guest.status,401);
  const created=await api.create(id,row);
  assert.deepEqual(created.image_paths,paths);
  assert.deepEqual((await api.get(id)).image_paths,paths);
  assert.equal((await send('/images/'+paths.at(-1))).status,200);
  assert.throws(()=>api.save(id,{...row,image_paths:[...paths,paths[0]],details:{} }),/property photos/);
  await assert.rejects(api.save(id,{...row,image_paths:[...paths,id+'/missing.jpg'],details:{}}),/upload is missing/);
  await assert.rejects(api.save(id,{...row,image_paths:[...paths,randomUUID()+'/other.jpg'],details:{}}),/Invalid property photos/);
  const saved=await api.save(id,{...row,image_paths:paths.slice(0,11),details:{photo_alt:row.details.photo_alt.slice(0,11)}});
  assert.equal(saved.image_paths.length,11);
  for(const path of paths.slice(11))for(const size of [720,1080])objects.set('display/v1/'+size+'/'+path+'.webp',Buffer.from('preview'));
  await api.cleanImages(id,paths);
  assert.equal(objects.size,11);
  assert.deepEqual(await api.delete(id),{cleanupFailed:false});
  assert.equal(objects.size,0);
});

test('photo limit migration preserves properties, contacts, activity, and array validation', ()=>{
  const sqlite=new DatabaseSync(':memory:');
  const schema=readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8');
  sqlite.exec('PRAGMA foreign_keys=ON;'+schema.replace("CHECK(json_type(image_paths)='array')","CHECK(json_type(image_paths)='array' AND json_array_length(image_paths)<=10)"));
  const id=randomUUID();
  const photos=JSON.stringify([id+'/one.jpg']);
  sqlite.prepare("INSERT INTO pl2_properties(id,title,offer,property_type,location,price,price_period,description,image_paths) VALUES(?,?,?,?,?,?,?,?,?)").run(id,'Existing','rent','Villa','Rawai',25000,'month','Test',photos);
  sqlite.prepare('INSERT INTO pl2_property_contacts(property_id,name) VALUES(?,?)').run(id,'Owner');
  sqlite.prepare('INSERT INTO pl2_listing_views(listing_id,viewer,last_seen) VALUES(?,?,?)').run(id,'viewer',1);
  sqlite.prepare('INSERT INTO pl2_listing_presence(listing_id,visit_hash,started_at,last_seen,active) VALUES(?,?,?,?,?)').run(id,'visit',1,1,1);
  sqlite.prepare('INSERT INTO pl2_listing_activity_minutes(listing_id,minute,view_count) VALUES(?,?,?)').run(id,1,1);
  sqlite.exec('BEGIN;'+readFileSync(new URL('../migrations/20261226_unlimited_admin_photos.sql',import.meta.url),'utf8')+'COMMIT;');
  assert.equal(sqlite.prepare('SELECT image_paths FROM pl2_properties').get().image_paths,photos);
  for(const table of ['pl2_property_contacts','pl2_listing_views','pl2_listing_presence','pl2_listing_activity_minutes'])assert.equal(sqlite.prepare('SELECT count(*) AS n FROM '+table).get().n,1);
  assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
  sqlite.prepare('UPDATE pl2_properties SET image_paths=? WHERE id=?').run(JSON.stringify(Array.from({length:52},(_,i)=>id+'/'+i+'.jpg')),id);
  assert.equal(sqlite.prepare('SELECT json_array_length(image_paths) AS n FROM pl2_properties').get().n,52);
  assert.throws(()=>sqlite.prepare('UPDATE pl2_properties SET image_paths=?').run('{}'),/CHECK constraint failed/);
  sqlite.prepare('DELETE FROM pl2_properties WHERE id=?').run(id);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM pl2_property_contacts').get().n,0);
  sqlite.close();
});

test('the fallback favicon leads to the same logo as the HTML icon',async()=>{
  const {env}=harness();
  const worker=makeWorker({'/brand-mark.png':new Uint8Array([1,2,3])});
  const response=await worker.fetch(new Request('https://stage.invalid/favicon.ico'),env);
  assert.equal(response.status,302);
  const icon=await worker.fetch(new Request(response.headers.get('location')),env);
  assert.equal(icon.status,200);
  assert.equal(icon.headers.get('content-type'),'image/png');
});

test('listing metadata, embedded JSON and WhatsApp preserve literal dollar text and the public reference',async()=>{
  const {env,send}=harness();
  const api=createApi(send),id=randomUUID();
  const title='Pool villa $& garden';
  const description="Ref. EXAMPLE-2BR-3.5M\nUS$1,500, $$ and $' stay unchanged.";
  await api.create(id,{title,description,offer:'rent',location:'Chalong',property_type:'Villa',
    price:25000,price_period:'month',bedrooms:2,bathrooms:2,status:'published',features:[],image_paths:[]});
  const worker=makeWorker({'/index.html':readFileSync(new URL('../index.html',import.meta.url),'utf8')});
  const page=await worker.fetch(new Request('https://stage.invalid/property/'+id),env);
  assert.equal(page.status,200);
  const html=await page.text();
  assert.ok(html.includes('<title>Pool villa $&amp; garden | Phuket Living</title>'));
  for (const kind of ['ld\\+json','json']){
    const data=JSON.parse(html.match(new RegExp('<script type="application/'+kind+'"[^>]*>([^<]+)</script>'))[1]);
    assert.equal(data.description,description);
  }
  const link=html.match(/href="(https:\/\/wa.me\/66960122530\?text=[^"]+)"/)[1];
  const message=new URL(link).searchParams.get('text');
  assert.ok(message.includes('Reference: EXAMPLE-2BR-3.5M'));
  assert.ok(message.includes('/property/'+id));
});

test('duration search includes rentals advertised for both terms without guessing from flexible alone',async()=>{
  const api=createApi(harness().send);
  const row={location:'Rawai',offer:'rent',price_period:'month',property_type:'House',
    description:'Example',price:40000,status:'published',bedrooms:2,bathrooms:1,features:[],image_paths:[]};
  const dual='Short & Long-Term Rental';
  for (const [title,term] of [[dual,'flexible'],['Short-term and long term rental',null],['Flexible stay','flexible'],[dual,'long'],['Short stay','short']]){
    await api.create(randomUUID(),{...row,title,details:{rental_term:term}});
  }
  await api.create(randomUUID(),{...row,title:dual,offer:'sale',price_period:'total'});
  await api.create(randomUUID(),{...row,title:dual,status:'pending'});
  const short=await api.search({term:'short'});
  assert.equal(short.count,3);
  assert.ok(short.rows.every(p=>p.offer==='rent'&&p.details.rental_term!=='long'&&p.title!=='Flexible stay'));
  assert.equal((await api.search({term:'long'})).count,3);
  assert.equal((await api.search({term:'flexible'})).count,2);
});

test('typing a neighborhood alias finds the same places as the map while retaining other filters',async()=>{
  const api=createApi(harness().send);
  const row={title:'Residence',offer:'rent',price_period:'month',property_type:'Apartment',
    description:'Example',price:40000,status:'published',bedrooms:1,bathrooms:1,features:[],image_paths:[]};
  for (const location of ['Bang Tao','Layan Bang Tao','Pa Klok','Rawai']){
    await api.create(randomUUID(),{...row,location});
  }
  assert.equal((await api.search({q:'Bangtao'})).count,2);
  assert.equal((await api.search({q:'Bang Thao',areas:['Layan']})).count,1);
  assert.equal((await api.search({q:'Pa Khlok'})).count,1);
  assert.equal((await api.search({q:'Bangtao',areas:['Rawai']})).count,0);
});

test('advertised studios use a consistent public bedroom count without changing the saved record',async()=>{
  const {env,send}=harness(),api=createApi(send);
  const row={location:'Rawai',offer:'rent',price_period:'month',property_type:'Condo',featured:true,
    description:'Furnished studio with balcony.',price:25000,status:'published',bedrooms:1,bathrooms:1,features:[],image_paths:[]};
  const id=randomUUID();
  await api.create(id,{...row,title:'Studio condo – Rawai'});
  await api.create(randomUUID(),{...row,title:'Furnished Studio for Rent',property_type:'Apartment'});
  await api.create(randomUUID(),{...row,title:'One-bedroom apartment near yoga studio'});
  await api.create(randomUUID(),{...row,title:'Studio for rent',description:'Includes a separate bedroom.'});
  await api.create(randomUUID(),{...row,title:'Studio for rent',property_type:'Commercial'});
  const studios=await api.search({beds:'0'});
  assert.equal(studios.count,2);
  assert.ok(studios.rows.every(p=>p.bedrooms===0));
  assert.equal((await api.search({beds:1})).count,3);
  const catalogue=await api.catalogue();
  assert.equal(catalogue.firstPage.rows.find(p=>p.id===id).bedrooms,0);
  assert.equal((await api.highlights()).find(p=>p.id===id).bedrooms,0);
  assert.equal((await api.get(id)).bedrooms,0);
  assert.equal((await api.get(id,{admin:true})).bedrooms,1);
  const worker=makeWorker({'/index.html':readFileSync(new URL('../index.html',import.meta.url),'utf8')});
  const html=await (await worker.fetch(new Request('https://stage.invalid/property/'+id),env)).text();
  assert.match(html,/Studio · 1 bathroom/);
  assert.match(html,/"numberOfBedrooms":0/);
});
