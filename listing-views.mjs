// Functional, anonymous listing presence. No cookies, Web Storage, fingerprint,
// analytics preference, persistent browser ID, or account is used.
// Erase the superseded consent-based identifier, if an older release saved one.
try {localStorage.removeItem('phuket-living-listing-viewers-v1');} catch {}
const HEARTBEAT=60000;
const visits=new Map();
function visitToken(id) {
  const existing=visits.get(id);
  if(existing)return existing;
  const token=crypto.randomUUID();
  visits.set(id,token);
  // The map is held in the current document only and is bounded.
  if(visits.size>100)visits.delete(visits.keys().next().value);
  return token;
}
export function viewText({period,count}={}) {
  if (!Number.isSafeInteger(count)||count<1) return '';
  if (period==='live') return count+' '+(count===1?'visitor is':'visitors are')+' viewing this listing now';
  if (period==='hour') return count+' '+(count===1?'view':'views')+' in the past hour';
  if (period==='day') return count+' '+(count===1?'view':'views')+' in the past 24 hours';
  return '';
}
export function watchListingViews(id,element,{readOnly=false}={}) {
  if (!element) return ()=>{};
  let token=null;
  try {if(!readOnly)token=visitToken(id);}catch{} 
  const url='/api/listing-views/'+encodeURIComponent(id);
  let timer,request,stopped=false,sequence=0,announced=false;
  const hide=()=>{element.hidden=true;element.textContent='';delete element.dataset.period;};
  const headers=action=>({'x-pl-activity':action,'x-pl-visit':token});
  function pause() {
    sequence++;
    clearTimeout(timer);
    request?.abort();
    request=null;
  }
  function leave() {
    pause();
    if(!announced||!token)return;
    announced=false;
    // Best-effort immediate removal; the server also expires presence after 120s.
    void fetch(url,{method:'POST',headers:headers('leave'),credentials:'omit',
      keepalive:true,cache:'no-store',priority:'low'}).catch(()=>{});
  }
  async function tick() {
    pause();
    if(stopped||document.visibilityState!=='visible'||!element.isConnected)return;
    const ticket=sequence,controller=new AbortController();
    request=controller;
    const timeout=setTimeout(()=>controller.abort(),8000);
    if(token)announced=true;
    try {
      const response=await fetch(url,{method:token?'POST':'GET',
        headers:token?headers('view'):{},signal:controller.signal,
        cache:'no-store',credentials:'omit',priority:'low'});
      if(!response.ok)throw Error('Activity unavailable');
      const data=await response.json();
      if(ticket!==sequence||stopped)return;
      const label=viewText(data);
      if(!label)hide();
      else {
        element.dataset.period=data.period;
        if(element.textContent!==label)element.textContent=label;
        element.hidden=false;
      }
    } catch {
      if(ticket===sequence&&!stopped)hide();
    } finally {
      clearTimeout(timeout);
      if(ticket===sequence&&!stopped) {
        request=null;
        if(document.visibilityState==='visible'&&element.isConnected)timer=setTimeout(tick,HEARTBEAT);
      }
    }
  }
  function visibility(){if(document.visibilityState==='visible')tick();else leave();}
  function restore(event){if(event.persisted)visibility();}
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('pagehide',leave);
  window.addEventListener('pageshow',restore);
  tick();
  return ()=>{
    stopped=true;leave();hide();
    document.removeEventListener('visibilitychange',visibility);
    window.removeEventListener('pagehide',leave);
    window.removeEventListener('pageshow',restore);
  };
}
