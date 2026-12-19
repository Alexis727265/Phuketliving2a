import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {listingViews,chooseViewCount} from '../cloudflare/listing-views.mjs';
import {viewText} from '../listing-views.mjs';
const id='00000000-0000-4000-8000-000000000001';
const second='00000000-0000-4000-8000-000000000002';
const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function fixture(){
  const sql=new DatabaseSync(':memory:');
  sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE pl2_properties(id TEXT PRIMARY KEY,status TEXT);");
  sql.exec(readFileSync(new URL('../migrations/20261219_anonymous_listing_activity.sql',import.meta.url),'utf8'));
  sql.prepare("INSERT INTO pl2_properties VALUES (?, 'published'), (?, 'pending')").run(id,second);
  const DB={prepare(query){return {bind(...args){return {query,args,run:async()=>sql.prepare(query).run(...args)}}}},async batch(statements){
    return statements.map(({query,args})=>({results:query.trim().startsWith('SELECT')?sql.prepare(query).all(...args):(sql.prepare(query).run(...args),[])}));
  }};
  return {sql,DB};
}
function request(token,{origin='https://phuketliving.cc.cd',agent='Mozilla/5.0',action='view'}={}){
  return new Request('https://phuketliving.cc.cd/api/listing-views/'+id,token?{method:'POST',headers:{origin,'x-pl-visit':token,'x-pl-activity':action,'user-agent':agent,'sec-fetch-site':'same-origin'}}:{});
}
const now=100020;
const value=r=>r.json();
test('all anonymous pages count without a consent cookie, heartbeat counts only once and excludes self',async()=>{
  const env=fixture();
  assert.deepEqual(await value(await listingViews(request(),env,id,now)),{period:null,count:0});
  assert.deepEqual(await value(await listingViews(request(a),env,id,now)),{period:null,count:0});
  await listingViews(request(a),env,id,now+60);
  assert.deepEqual(await value(await listingViews(request(),env,id,now+60)),{period:'live',count:1});
  assert.deepEqual(await value(await listingViews(request(b),env,id,now+60)),{period:'live',count:1});
  assert.deepEqual(await value(await listingViews(request(),env,id,now+60)),{period:'live',count:2});
  assert.equal(env.sql.prepare('SELECT SUM(view_count) n FROM pl2_listing_activity_minutes').get().n,2);
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM pl2_listing_presence').get().n,2);
  // leave is immediate; no fabricated historical view.
  assert.equal((await listingViews(request(a,{action:'leave'}),env,id,now+61)).status,204);
  assert.deepEqual(await value(await listingViews(request(),env,id,now+61)),{period:'live',count:1});
  await listingViews(request(b,{action:'leave'}),env,id,now+61);
  assert.deepEqual(await value(await listingViews(request(),env,id,now+61)),{period:'hour',count:2});
  assert.deepEqual(await value(await listingViews(request(),env,id,now+3720)),{period:'day',count:2});
  assert.deepEqual(await value(await listingViews(request(),env,id,now+86520)),{period:null,count:0});
});
test('known bots, invalid tokens, unpublished listings, cross-origin writes and old persistent tokens do not count',async()=>{
  const env=fixture();
  await assert.rejects(()=>listingViews(request(a,{origin:'https://evil.invalid'}),env,id,now),e=>e.status===403);
  await assert.rejects(()=>listingViews(request('bad'),env,id,now),e=>e.status===400);
  await assert.rejects(()=>listingViews(request(a),env,second,now),e=>e.status===404);
  assert.deepEqual(await value(await listingViews(request(a,{agent:'Googlebot'}),env,id,now)),{period:null,count:0});
  assert.deepEqual(await value(await listingViews(request(a),{...env,STAGING_READ_ONLY:'1'},id,now)),{period:null,count:0});
  const old=new Request('https://phuketliving.cc.cd/api/listing-views/'+id,{method:'POST',headers:{'x-pl-viewer':a}});
  assert.deepEqual(await value(await listingViews(old,env,id,now)),{period:null,count:0});
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM pl2_listing_presence').get().n,0);
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM pl2_listing_activity_minutes').get().n,0);
});
test('expired presence is not included and a later visitor prunes it; aggregate totals contain no visit hash',async()=>{
  const env=fixture();await listingViews(request(a),env,id,now);
  assert.deepEqual(await value(await listingViews(request(),env,id,now+120)),{period:'hour',count:1});
  await listingViews(request(b),env,id,now+121);
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM pl2_listing_presence').get().n,1);
  const fields=env.sql.prepare("PRAGMA table_info(pl2_listing_activity_minutes)").all().map(r=>r.name);
  assert.deepEqual(fields,['listing_id','minute','view_count']);
});
test('labels use strict priority and honestly distinguish visitors and views',()=>{
  assert.deepEqual(chooseViewCount({live:1,hour:3,day:5}),{period:'live',count:1});
  assert.equal(viewText({period:'live',count:1}),'1 visitor is viewing this listing now');
  assert.equal(viewText({period:'hour',count:3}),'3 views in the past hour');
  assert.equal(viewText({period:'day',count:7}),'7 views in the past 24 hours');
  assert.equal(viewText({period:null,count:0}),'');
});
test('same-origin Fetch Metadata works with the no-referrer policy; cross-site metadata does not',async()=>{
  const env=fixture();
  const headers={'x-pl-visit':a,'x-pl-activity':'view','sec-fetch-site':'same-origin','user-agent':'Mozilla/5.0'};
  const req=new Request('https://phuketliving.cc.cd/api/listing-views/'+id,{method:'POST',headers});
  assert.deepEqual(await value(await listingViews(req,env,id,now)),{period:null,count:0});
  assert.deepEqual(await value(await listingViews(request(),env,id,now)),{period:'live',count:1});
  const unsafe=new Request(req.url,{method:'POST',headers:{...headers,'sec-fetch-site':'cross-site'}});
  await assert.rejects(()=>listingViews(unsafe,env,id,now),e=>e.status===403);
});
