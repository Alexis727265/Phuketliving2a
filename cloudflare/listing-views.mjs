import {json,fail} from './media.mjs';

export const LIVE_SECONDS = 120;
export const HOUR_SECONDS = 3600;
export const DAY_SECONDS = 86400;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const visitPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const bots = /bot\b|crawler|spider|slurp|headless|preview|facebookexternalhit|whatsapp\/|curl\/|wget\//i;
const minute = seconds => Math.floor(seconds/60)*60;
export function chooseViewCount(row) {
  if (row?.live > 0) return {period:'live',count:Number(row.live)};
  if (row?.hour > 0) return {period:'hour',count:Number(row.hour)};
  if (row?.day > 0) return {period:'day',count:Number(row.day)};
  return {period:null,count:0};
}
export async function pruneListingActivity(env,now=Math.floor(Date.now()/1000)){
  if(env.STAGING_READ_ONLY==='1')return;
  return env.DB.batch([
    env.DB.prepare('DELETE FROM pl2_listing_presence WHERE last_seen<=?').bind(now-LIVE_SECONDS),
    env.DB.prepare('DELETE FROM pl2_listing_activity_minutes WHERE minute<?').bind(minute(now-DAY_SECONDS))
  ]);
}
export async function listingViews(req,env,id,now=Math.floor(Date.now()/1000)) {
  if (!uuid.test(id)) throw fail('Unknown listing.',404);
  if (!['GET','POST'].includes(req.method)) throw fail('Method not allowed.',405);
  if (env.STAGING_READ_ONLY==='1') return json(chooseViewCount(null));
  id=id.toLowerCase();
  const db=env.DB, currentMinute=minute(now), hour=minute(now-HOUR_SECONDS), day=minute(now-DAY_SECONDS);
  const statements=[];
  let visit='';
  const action=req.headers.get('x-pl-activity');
  if (req.method==='POST' && action) {
    const origin=req.headers.get('origin'),site=req.headers.get('sec-fetch-site');
    // The site's no-referrer policy can suppress Origin on a same-origin
    // browser POST. Fetch Metadata still proves the same-origin context.
    if ((origin && origin!=='null' && origin!==new URL(req.url).origin) ||
      (site && site!=='same-origin') || ((!origin || origin==='null') && site!=='same-origin')) {
      throw fail('Open the listing to update its activity.',403);
    }
    const token=req.headers.get('x-pl-visit')||'';
    if (!visitPattern.test(token)||!['view','leave'].includes(action)) throw fail('Invalid listing activity.',400);
    // The token lives only in this page's memory and is different for every listing.
    // No IP, account, cookie, browser identifier or fingerprint is stored.
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id+':'+token.toLowerCase()));
    visit=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    if (action==='leave') {
      await db.prepare('UPDATE pl2_listing_presence SET active=0 WHERE listing_id=? AND visit_hash=?').bind(id,visit).run();
      return new Response(null,{status:204,headers:{'cache-control':'private, no-store'}});
    }
    const agent=req.headers.get('user-agent')||'';
    if (agent && !bots.test(agent) && !req.cf?.botManagement?.verifiedBot) {
      // Atomic D1 batch: remove expired presence, increment only for a newly
      // active page session, then renew that transient presence. Historical
      // rows contain ONLY anonymous per-minute totals, never individual tokens.
      statements.push(db.prepare('DELETE FROM pl2_listing_presence WHERE last_seen<=?').bind(now-LIVE_SECONDS));
      statements.push(db.prepare(`INSERT INTO pl2_listing_activity_minutes(listing_id,minute,view_count)
        SELECT id,?,1 FROM pl2_properties WHERE id=? AND status='published'
        AND NOT EXISTS(SELECT 1 FROM pl2_listing_presence WHERE listing_id=? AND visit_hash=?)
        ON CONFLICT(listing_id,minute) DO UPDATE SET view_count=view_count+1`).bind(currentMinute,id,id,visit));
      statements.push(db.prepare(`INSERT INTO pl2_listing_presence(listing_id,visit_hash,started_at,last_seen,active)
        SELECT id,?,?,?,1 FROM pl2_properties WHERE id=? AND status='published'
        ON CONFLICT(listing_id,visit_hash) DO UPDATE SET last_seen=excluded.last_seen,active=1
        WHERE pl2_listing_presence.active=0 OR pl2_listing_presence.last_seen<=excluded.last_seen-30`).bind(visit,now,now,id));
    }
  } else if(req.method==='POST' && req.headers.has('x-pl-viewer')) {
    // An older cached page might send its formerly consent-based token.
    // Do not read or persist that token: only read public aggregate counts.
  }
  statements.push(db.prepare(`SELECT p.id,
      (SELECT COUNT(*) FROM pl2_listing_presence
       WHERE listing_id=p.id AND active=1 AND last_seen>? AND visit_hash<>?) AS live,
      (SELECT COALESCE(SUM(CASE WHEN minute>=? THEN view_count ELSE 0 END),0)
       FROM pl2_listing_activity_minutes WHERE listing_id=p.id AND minute>=?) AS hour,
      (SELECT COALESCE(SUM(view_count),0) FROM pl2_listing_activity_minutes WHERE listing_id=p.id AND minute>=?) AS day,
      (SELECT started_at FROM pl2_listing_presence WHERE listing_id=p.id AND visit_hash=? AND last_seen>?) AS own_start
    FROM pl2_properties p WHERE p.id=? AND p.status='published'`)
    .bind(now-LIVE_SECONDS,visit,hour,day,day,visit,now-LIVE_SECONDS,id));
  const result=await db.batch(statements);
  const row=result.at(-1).results[0];
  if (!row) throw fail('Unknown listing.',404);
  // The visitor should see interest from other visits, not their own current view.
  if (row.own_start!=null) {
    if(minute(row.own_start)>=hour)row.hour=Math.max(0,row.hour-1);
    if(minute(row.own_start)>=day)row.day=Math.max(0,row.day-1);
  }
  return json(chooseViewCount(row));
}
