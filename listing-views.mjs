const choiceKey='phuket-living-analytics-v2';
const viewerKey='phuket-living-listing-viewers-v1';
const day=86400000;
const heartbeat=45000;
const tokenPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function viewText({period,count}={}) {
  if (!Number.isSafeInteger(count)||count<1) return '';
  const people=count===1?'person':'people';
  if (period==='live') return count+' '+people+(count===1?' is':' are')+' viewing this listing now';
  if (period==='hour') return count+' '+people+' viewed this listing in the past hour';
  if (period==='day') return count+' '+people+' viewed this listing in the past 24 hours';
  return '';
}
function viewerToken(id) {
  try {
    const choice=JSON.parse(localStorage.getItem(choiceKey));
    const now=Date.now(),age=now-choice?.savedAt;
    if (choice?.value!=='allow'||!Number.isFinite(age)||age<0||age>=180*day) {
      localStorage.removeItem(viewerKey);
      return null;
    }
    const raw=JSON.parse(localStorage.getItem(viewerKey))||{};
    const records=Object.fromEntries(Object.entries(raw).filter(([,v])=>
      tokenPattern.test(v?.token||'') && Number.isFinite(v.lastSeen) && now-v.lastSeen>=0 && now-v.lastSeen<day));
    const token=records[id]?.token||crypto.randomUUID();
    records[id]={token,lastSeen:now};
    // Bound local storage even for users browsing thousands of properties.
    const limited=Object.fromEntries(Object.entries(records).sort((a,b)=>b[1].lastSeen-a[1].lastSeen).slice(0,200));
    localStorage.setItem(viewerKey,JSON.stringify(limited));
    return token;
  } catch { return null; }
}
export function watchListingViews(id, element, {readOnly=false}={}) {
  if (!element) return ()=>{};
  let timer,request,stopped=false,sequence=0;
  const hide=()=>{element.hidden=true;element.textContent='';delete element.dataset.period;};
  function pause() {
    sequence++;
    clearTimeout(timer);
    request?.abort();
    request=null;
  }
  async function tick() {
    pause();
    if (stopped||document.visibilityState!=='visible'||!element.isConnected) return;
    const ticket=sequence;
    const controller=new AbortController();
    request=controller;
    const token=readOnly?null:viewerToken(id);
    const timeout=setTimeout(()=>controller.abort(),8000);
    try {
      const response=await fetch('/api/listing-views/'+encodeURIComponent(id),{
        method:token?'POST':'GET',headers:token?{'x-pl-viewer':token}:{},
        signal:controller.signal,cache:'no-store',credentials:'same-origin'
      });
      if (!response.ok) throw Error('Activity unavailable');
      const data=await response.json();
      if (ticket!==sequence||stopped) return;
      const label=viewText(data);
      if (!label) hide();
      else {
        element.dataset.period=data.period;
        if (element.textContent!==label) element.textContent=label;
        element.hidden=false;
      }
    } catch {
      if (ticket===sequence&&!stopped) hide();
    } finally {
      clearTimeout(timeout);
      if(ticket===sequence&&!stopped) {
        request=null;
        if (document.visibilityState==='visible'&&element.isConnected) timer=setTimeout(tick,heartbeat);
      }
    }
  }
  function visibility() { if(document.visibilityState==='visible')tick();else pause(); }
  function consentChanged(event) { if(event.key===choiceKey||event.key===null)tick(); }
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('pagehide',pause);
  window.addEventListener('pageshow',visibility);
  window.addEventListener('storage',consentChanged);
  tick();
  return ()=>{
    stopped=true;pause();hide();
    document.removeEventListener('visibilitychange',visibility);
    window.removeEventListener('pagehide',pause);
    window.removeEventListener('pageshow',visibility);
    window.removeEventListener('storage',consentChanged);
  };
}
