import {roomLabels} from './cloudflare/listing.mjs';
import {displayPrice,displayPeriod,shortTermPriceMarkup} from './pricing.mjs';
import {cardPhotos} from './card-photos.mjs';
import {webImage} from './cloudflare/client.mjs';
export const $=(q,root=document)=>root.querySelector(q);
export const $$=(q,root=document)=>[...root.querySelectorAll(q)];
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const cleanTitle=s=>String(s||'').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu,'').trim().toLowerCase().replace(/(^|[\s—–])\p{L}/gu,c=>c.toUpperCase()).replace(/\b(Phuket|Condo|Villa|For|Rent|Sale|And|Or)\b/g,c=>c).replace(/\s+/g,' ');
export const photoAlt=(property,index)=>property.details?.photo_alt?.[index] ||
  `${cleanTitle(property.title)} – property photo ${index+1}`;
export const price=displayPrice;
export const period=displayPeriod;
export const ref=p=>{const m=p.description?.match(/(?:REF(?:ERENCE)?\s*[:：]\s*)([A-Z0-9]+(?:[.-][A-Z0-9]+)*)/i);return m?.[1]||p.id;};
export const link=p=>location.origin+'/property/'+p.id;
export const whatsapp=(p,intent='I would like to ask about this property',extra='')=>'https://wa.me/66960122530?text='+encodeURIComponent(`Hello Phuket Living, ${intent}.\n\n${p.title}\nReference: ${ref(p)}\n${link(p)}${extra?'\n\n'+extra:''}`);
let timer;export function toast(text){$('#toast').textContent=text;$('#toast').classList.add('visible');clearTimeout(timer);timer=setTimeout(()=>$('#toast').classList.remove('visible'),4000);}
export async function share(p){const data={title:cleanTitle(p.title),text:'View this property on Phuket Living',url:link(p)};if(navigator.share&&(!navigator.canShare||navigator.canShare(data))){try{await navigator.share(data);return;}catch(e){if(e.name==='AbortError')return;}}await copy(link(p));}
export async function copy(value){try{await navigator.clipboard.writeText(value);toast('Property link copied');}catch{const d=$('#confirm-dialog');d.innerHTML='<h3>Copy this property link</h3><input readonly aria-label="Property link"><button class="btn" data-close>Done</button>';d.querySelector('input').value=value;d.querySelector('[data-close]').onclick=()=>d.close();d.showModal();d.querySelector('input').select();}}
export function storageGet(key,otherwise){try{return JSON.parse(localStorage.getItem(key))??otherwise;}catch{return otherwise;}}
export function readFavorites() {
  const value = storageGet('phuket-living-saved', []);
  return (Array.isArray(value) ? value : [])
    .filter(id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id))
    .map(id => id.toLowerCase());
}
export const favorites=new Set(readFavorites());
export function syncFavorites(persist = false){if(persist)try{if(favorites.size)localStorage.setItem('phuket-living-saved',JSON.stringify([...favorites]));else localStorage.removeItem('phuket-living-saved');}catch{}const n=$('#saved-count');if(n)n.textContent=favorites.size||'';$$('[data-favorite]').forEach(b=>{const saved=favorites.has(b.dataset.favorite);b.setAttribute('aria-pressed',String(saved));b.setAttribute('aria-label',saved?'Remove from saved properties':'Save property');b.textContent=saved?'♥':'♡';});}
export function favoriteButton(p,cls='favorite'){return `<button class="icon-btn ${cls}" type="button" data-favorite="${p.id}" aria-label="Save property" aria-pressed="${favorites.has(p.id)}">${favorites.has(p.id)?'♥':'♡'}</button>`;}
export function card(p,{deferPhoto=false}={}) {
  const shortRates=shortTermPriceMarkup(p,esc);
  const media = cardPhotos({
    paths:p.image_paths || [], image:webImage, alt:i=>photoAlt(p,i), escape:esc,
    href:`/property/${p.id}`, title:cleanTitle(p.title), defer:deferPhoto, propertyId:p.id,
    tag:p.featured?'FEATURED':p.offer==='sale'?'FOR SALE':p.property_type.toUpperCase()
  });
  return `<article class="property-card">${media}${favoriteButton(p)}<div class="card-body"><p class="card-location">${esc(p.location)} · ${p.offer==='sale'?'FOR SALE':'FOR RENT'}</p><a href="/property/${p.id}" data-property="${p.id}"><h3 class="card-title">${esc(cleanTitle(p.title))}</h3></a><div class="card-facts">${roomLabels(p).map(label=>`<span>${esc(label)}</span>`).join('')}${p.size_sqm?`<span>${Number(p.size_sqm).toLocaleString()} m²</span>`:''}</div>${shortRates}<div class="card-footer"><strong class="card-price">${shortRates?'<span class="listed-rate-label">'+(p.offer==='sale'?'Sale price':'Listed rate')+'</span>':''}${price(p)} <small>${period(p)}</small></strong><button class="icon-btn card-share" type="button" data-share="${p.id}" aria-label="Share ${esc(cleanTitle(p.title))}"><svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></button></div></div></article>`;}
export async function compressImage(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Select JPG, PNG or WebP photos.');
  const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
  try{
    const scale=Math.min(1,7680/Math.max(bitmap.width,bitmap.height),4320/Math.min(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    // Preserve the maximum JPEG quality unless Cloudflare's request ceiling requires a reduction.
    for(const quality of [1,.98,.95,.9]){
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not prepare this photo')),'image/jpeg',quality));
      if(blob.size<=100_000_000)return blob;
    }
    throw Error('This photo exceeds Cloudflare’s 100 MB upload limit after preparation.');
  }finally{bitmap.close();}
}
export async function compressPreview(file){
  const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
  const canvas=document.createElement('canvas');
  try{
    const base=Math.min(1,1280/Math.max(bitmap.width,bitmap.height),720/Math.min(bitmap.width,bitmap.height));
    for(const factor of [1,.75,.5]){
      canvas.width=Math.max(1,Math.round(bitmap.width*base*factor));
      canvas.height=Math.max(1,Math.round(bitmap.height*base*factor));
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      for(const quality of [.72,.5,.3,.12]){
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
        if(blob?.size<=80_000)return blob;
      }
    }
    throw Error('Could not prepare a small photo preview. Please select the photo again.');
  }finally{bitmap.close();canvas.width=canvas.height=1;}
}
let observer;
export function observe() {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!observer) {
    document.body.classList.add('motion-ready');
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in-view');
        observer.unobserve(entry.target);
      }
    }, { threshold: .06 });
  }
  $$('.reveal:not(.in-view)').forEach(element => observer.observe(element));
}

