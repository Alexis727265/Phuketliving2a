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
  sql.exec(readFileSync(new URL('../migrations/20261219_listing_views.sql',import.meta.url),'utf8'));
  sql.prepare("INSERT INTO pl2_properties VALUES (?, 'published'), (?, 'pending')").run(id,second);
  const DB={prepare(query){return {bind(...args){return {query,args}}}},async batch(statements){
    return statements.map(({query,args})=>({results:query.trim().startsWith('SELECT')?sql.prepare(query).all(...args):(sql.prepare(query).run(...args),[])}));
  }};
  return {sql,DB};
}
function request(token,origin='https://phuketliving.cc.cd',agent='Mozilla/5.0'){
  return new Request('https://phuketliving.cc.cd/api/listing-views/'+id,token?{method:'POST',headers:{origin,'x-pl-viewer':token,'user-agent':agent,'sec-fetch-site':'same-origin'}}:{});
}
const now=100000;
const value=r=>r.json();
test('live, hour, 24h, then hidden; refreshes deduplicate and exclude self',async()=>{
  const env=fixture();
  assert.deepEqual(await value(await listingViews(request(),env,id,now)),{period:null,count:0});
  assert.deepEqual(await value(await listingViews(request(a),env,id,now)),{period:null,count:0});
  await listingViews(request(a),env,id,now+5);
  assert.deepEqual(await value(await listingViews(request(),env,id,now+5)),{period:'live',count:1});
  assert.deepEqual(await value(await listingViews(request(b),env,id,now+5)),{period:'live',count:1});
  assert.deepEqual(await value(await listingViews(request(),env,id,now+20)),{period:'live',count:2});
  assert.deepEqual(await value(await listingViews(request(),env,id,now+95)),{period:'hour',count:2});
  assert.deepEqual(await value(await listingViews(request(),env,id,now+3605)),{period:'day',count:2});
  assert.deepEqual(await value(await listingViews(request(),env,id,now+86405)),{period:null,count:0});
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM pl2_listing_views').get().n,0);
});
test('blocks cross-origin writes, invalid tokens, unpublished listings and bots; stage writes nothing',async()=>{
  const env=fixture();
  await assert.rejects(()=>listingViews(request(a,'https://example.com'),env,id,now),e=>e.status===403);
  await assert.rejects(()=>listingViews(request('bad'),env,id,now),e=>e.status===400);
  await assert.rejects(()=>listingViews(request(a),env,second,now),e=>e.status===404);
  assert.deepEqual(await value(await listingViews(request(a,undefined,'Googlebot'),env,id,now)),{period:null,count:0});
  assert.deepEqual(await value(await listingViews(request(a),{...env,STAGING_READ_ONLY:'1'},id,now)),{period:null,count:0});
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM pl2_listing_views').get().n,0);
});
test('labels use strict priority and correct singular/plural',()=>{
  assert.deepEqual(chooseViewCount({live:1,hour:3,day:5}),{period:'live',count:1});
  assert.equal(viewText({period:'live',count:1}),'1 person is viewing this listing now');
  assert.equal(viewText({period:'hour',count:3}),'3 people viewed this listing in the past hour');
  assert.equal(viewText({period:'day',count:7}),'7 people viewed this listing in the past 24 hours');
  assert.equal(viewText({period:null,count:0}),'');
});
