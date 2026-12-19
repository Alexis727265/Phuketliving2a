import {json,fail} from './media.mjs';

export const LIVE_SECONDS = 90;
export const HOUR_SECONDS = 3600;
export const DAY_SECONDS = 86400;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const viewerPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const bots = /bot\b|crawler|spider|slurp|headless|preview|facebookexternalhit|whatsapp\/|curl\/|wget\//i;
export function chooseViewCount(row) {
  if (row?.live > 0) return {period:'live',count:Number(row.live)};
  if (row?.hour > 0) return {period:'hour',count:Number(row.hour)};
  if (row?.day > 0) return {period:'day',count:Number(row.day)};
  return {period:null,count:0};
}
export async function listingViews(req, env, id, now = Math.floor(Date.now()/1000)) {
  if (!uuid.test(id)) throw fail('Unknown listing.',404);
  if (!['GET','POST'].includes(req.method)) throw fail('Method not allowed.',405);
  if (env.STAGING_READ_ONLY === '1') return json(chooseViewCount(null));
  const db=env.DB;
  const statements=[db.prepare('DELETE FROM pl2_listing_views WHERE last_seen<=?').bind(now-DAY_SECONDS)];
  let viewer='';
  if (req.method === 'POST') {
    if (req.headers.get('origin') !== new URL(req.url).origin ||
       (req.headers.get('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin')) {
      throw fail('Open the listing to update its activity.',403);
    }
    const token=req.headers.get('x-pl-viewer') || '';
    if (!viewerPattern.test(token)) throw fail('Invalid viewer token.',400);
    // The browser issues a random, listing-specific identifier after consent.
    // Store only its hash, not the token, address, browser fingerprint or account.
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id.toLowerCase()+':'+token.toLowerCase()));
    viewer=Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,'0')).join('');
    const agent=req.headers.get('user-agent')||'';
    if (agent && !bots.test(agent) && !req.cf?.botManagement?.verifiedBot) {
      statements.push(db.prepare(`INSERT INTO pl2_listing_views(listing_id,viewer,last_seen)
        SELECT id,?,? FROM pl2_properties WHERE id=? AND status='published'
        ON CONFLICT(listing_id,viewer) DO UPDATE SET last_seen=excluded.last_seen
        WHERE pl2_listing_views.last_seen <= excluded.last_seen-20`).bind(viewer,now,id.toLowerCase()));
    }
  }
  statements.push(db.prepare(`SELECT p.id,
      COALESCE(SUM(v.last_seen>?),0) AS live,
      COALESCE(SUM(v.last_seen>?),0) AS hour,
      COUNT(v.viewer) AS day
    FROM pl2_properties p LEFT JOIN pl2_listing_views v
      ON v.listing_id=p.id AND v.last_seen>? AND v.viewer<>?
    WHERE p.id=? AND p.status='published' GROUP BY p.id`)
    .bind(now-LIVE_SECONDS,now-HOUR_SECONDS,now-DAY_SECONDS,viewer,id.toLowerCase()));
  const result=await db.batch(statements);
  const row=result.at(-1).results[0];
  if (!row) throw fail('Unknown listing.',404);
  return json(chooseViewCount(row));
}
