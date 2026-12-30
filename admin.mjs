import {roomLabels} from './cloudflare/listing.mjs';
import {$,$$,esc,cleanTitle,price,period,ref,toast,compressImage,compressPreview} from './ui.mjs';
import {webImage} from './cloudflare/client.mjs';
import {areaGroups, areaOptionKey} from './areas.mjs';
import {validateVideoFile} from './video.mjs';
let ctx,all=[],editorDirty=false,saving=false,photoBusy=false,videoChecking=false,editorState=null;
export async function setupAdmin(context){ctx=context;const d=$('#admin-dialog');if(!d.open)d.showModal();if(ctx.api.isLoggedIn())await dashboard();else login();}
function login(){const mount=$('#admin-mount');mount.innerHTML='<h2>Admin sign-in</h2><p>Sign in with your approved email address to view website enquiries and manage properties.</p><a class="btn" href="/studio">Sign in again</a>'; }
async function dashboard(message=''){const mount=$('#admin-mount');mount.innerHTML='<div class="admin-top"><div><p class="eyebrow brand-label"><img class="brand-emblem" src="/brand-mark.png" width="40" height="33" alt=""><span>YOUR ISLAND COLLECTION</span></p><h2>Property <em>studio.</em></h2></div><div class="admin-toolbar"><button class="btn small" id="admin-create">Add property <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></button><button class="btn outline small" id="admin-refresh">Refresh</button><button class="btn outline small" id="admin-logout">Sign out</button></div></div><p id="admin-notice" role="status" class="feedback"></p><section class="admin-messages" aria-labelledby="admin-inbox-title"><h3 id="admin-inbox-title">Website enquiries</h3><p>Messages sent through the website form appear here. WhatsApp messages are in WhatsApp.</p><div class="admin-toolbar"><button type="button" class="btn outline small" id="inbox-refresh">Refresh enquiries</button></div><p id="inbox-status" role="status"></p><div id="inbox-messages"></div><div id="inbox-pagination" class="admin-toolbar" role="group" aria-label="Enquiry pages" hidden><button type="button" class="btn outline small" id="inbox-previous">Newer enquiries</button><button type="button" class="btn outline small" id="inbox-next">Older enquiries</button></div></section><div id="admin-body"><div class="skeleton"></div></div>';$('#admin-notice').textContent=message;$('#admin-create').onclick=()=>edit();$('#admin-refresh').onclick=()=>dashboard();$('#admin-logout').onclick=async()=>{try{await ctx.api.logout();}catch{toast('Signed out on this device. The server could not be reached.');}login();};
const inbox = setupInbox(mount);
const body = $('#admin-body', mount);
try{const properties=await ctx.api.all();if(!body.isConnected)return;all=properties;const counts=[['Total properties',all.length],['Published',all.filter(p=>p.status==='published').length],['Draft / pending',all.filter(p=>p.status==='pending').length],['Rentals',all.filter(p=>p.offer==='rent').length],['For sale',all.filter(p=>p.offer==='sale').length]];body.innerHTML=`<div class="admin-stats">${counts.map(([label,count])=>`<div class="stat"><strong>${count}</strong><small>${label}</small></div>`).join('')}</div>${all.some(p=>Number(p.price)<100)?'<div class="admin-warning">Some existing prices are below ฿100. These values are unchanged. Please check them before sharing those listings.</div>':''}<div class="admin-filters"><label>Quick search<input id="admin-search" type="search" placeholder="Title, area, reference or property ID"></label><label>Status<select id="admin-status"><option value="">All statuses</option><option value="published">Published</option><option value="pending">Draft / pending</option><option value="rejected">Unpublished</option></select></label></div><div id="admin-list"></div>`;
function renderRows(){const q=$('#admin-search').value.toLowerCase().trim(),status=$('#admin-status').value;const rows=all.filter(p=>(!status||p.status===status)&&(!q||[p.title,p.location,p.id,p.description].join(' ').toLowerCase().includes(q)));$('#admin-list').innerHTML=rows.map(p=>`<article class="admin-item">${p.image_paths?.[0]?`<img src="${esc(webImage(p.image_paths[0],{admin:true}))}" alt="${esc(p.property_type)} in ${esc(p.location)}" loading="lazy">`:'<span>✳</span>'}<div><span class="status-tag ${p.status}">${p.status==='pending'?'Draft / pending':p.status==='rejected'?'Unpublished':p.status}${p.featured?' · Featured':''}</span><h3>${esc(cleanTitle(p.title))}</h3><p>${esc(p.location)} · ${price(p)} ${period(p)}</p><p>Updated ${new Date(p.updated_at||p.created_at).toLocaleDateString('en-GB')} · ID ${p.id.slice(0,8)}</p></div><div class="admin-row-actions"><button data-edit="${p.id}">Edit</button><button data-video="${p.id}">${p.video_path?'Edit video':'Add video'}</button><button data-preview="${p.id}">Preview</button><button data-status="${p.id}">${p.status==='published'?'Unpublish':'Publish'}</button><button data-delete="${p.id}" class="danger">Delete</button></div></article>`).join('')||'<div class="empty"><h3>No matching properties.</h3><p>Try another search or add your first listing.</p></div>';$$('[data-edit]').forEach(b=>b.onclick=()=>edit(all.find(p=>p.id===b.dataset.edit)));$$('[data-video]').forEach(b=>b.onclick=()=>edit(all.find(p=>p.id===b.dataset.video),'video'));$$('[data-preview]').forEach(b=>b.onclick=()=>preview(all.find(p=>p.id===b.dataset.preview)));$$('[data-status]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const p=all.find(p=>p.id===b.dataset.status);await ctx.api.setStatus(p.id,p.status==='published'?'rejected':'published');await dashboard('Listing status updated.');await ctx.onChange();}catch(error){toast(error.message);b.disabled=false;}});$$('[data-delete]').forEach(b=>b.onclick=()=>deleteListing(all.find(p=>p.id===b.dataset.delete)));}
$('#admin-search').oninput=renderRows;$('#admin-status').onchange=renderRows;renderRows();
}catch(error){body.innerHTML='<div class="empty"><h3>Unable to load properties.</h3><p></p></div>';body.querySelector('p').textContent=error.message;}
await inbox;
}
function setupInbox(mount) {
  const status = $('#inbox-status', mount);
  const list = $('#inbox-messages', mount);
  const refresh = $('#inbox-refresh', mount);
  const pagination = $('#inbox-pagination', mount);
  const previous = $('#inbox-previous', mount);
  const next = $('#inbox-next', mount);
  let page = 1;
  let pages = 1;
  let loading = false;
  let deleting = false;

  async function load(target = page) {
    if (loading || deleting) return;
    loading = true;
    status.textContent = 'Loading enquiries…';
    refresh.disabled = previous.disabled = next.disabled = true;
    list.setAttribute('aria-busy', 'true');
    list.replaceChildren();
    try {
      let result = await ctx.api.messagePage(target);
      const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
      if (target > lastPage) result = await ctx.api.messagePage(lastPage);
      if (!list.isConnected) return;
      page = result.page;
      pages = Math.max(1, Math.ceil(result.total / result.pageSize));
      status.textContent = result.total
        ? `${result.total} ${result.total === 1 ? 'enquiry' : 'enquiries'} · Page ${page} of ${pages}`
        : 'No website enquiries yet.';
      list.innerHTML = result.messages.map(message => {
        const received = new Date(message.created_at);
        return `<article class="admin-message">
          <strong>${esc(message.name)}</strong>
          <p>${esc(message.email)} · <time datetime="${esc(message.created_at)}">${esc(received.toLocaleDateString('en-GB'))}</time></p>
          ${Date.now() - received.getTime() >= 90 * 86400000 ? '<p><strong>Review retention</strong> · Check the last contact, including replies outside this inbox. After 90 days, delete closed inquiries unless a continuing purpose or legal duty requires retention.</p>' : ''}
          <p class="admin-message-text">${esc(message.message)}</p>
          <button class="btn outline small" type="button" data-delete-message="${esc(message.id)}">Delete enquiry</button>
        </article>`;
      }).join('');
      pagination.hidden = pages <= 1;
      const deleteButtons = $$('[data-delete-message]', list);
      for (const button of deleteButtons) {
        button.onclick = async () => {
          const confirmed = await confirmAction({
            title: 'Delete this enquiry?',
            message: 'This removes the website enquiry from the property studio.',
            action: 'Delete enquiry',
            danger: true,
          });
          if (!confirmed || deleting || !button.isConnected) return;
          deleting = true;
          const enabled = [refresh, previous, next, ...deleteButtons].filter(control => !control.disabled);
          enabled.forEach(control => { control.disabled = true; });
          try {
            await ctx.api.deleteMessage(button.dataset.deleteMessage);
          } catch (error) {
            toast(error.message);
            return;
          } finally {
            deleting = false;
            enabled.forEach(control => { control.disabled = false; });
          }
          await load();
          toast('Enquiry deleted.');
        };
      }
    } catch (error) {
      status.textContent = `Unable to load enquiries. ${error.message}`;
      pagination.hidden = true;
    } finally {
      loading = false;
      refresh.disabled = false;
      previous.disabled = page <= 1;
      next.disabled = page >= pages;
      list.removeAttribute('aria-busy');
    }
  }

  refresh.onclick = () => load();
  previous.onclick = () => load(page - 1);
  next.onclick = () => load(page + 1);
  return load();
}
function confirmAction({title,message,action='Confirm',danger=false}){return new Promise(resolve=>{const d=$('#confirm-dialog');d.innerHTML=`<h2>${esc(title)}</h2><p>${esc(message)}</p><div class="admin-toolbar"><button class="btn outline" id="confirm-cancel">Cancel</button><button class="btn ${danger?'danger':''}" id="confirm-action">${esc(action)}</button></div>`;let result=false;d.onclose=()=>{d.onclose=null;resolve(result);};$('#confirm-cancel').onclick=()=>d.close();$('#confirm-action').onclick=()=>{result=true;d.close();};d.showModal();$('#confirm-cancel').focus();});}
async function deleteListing(p){const accepted=await confirmAction({title:'Delete this property?',message:`“${cleanTitle(p.title)}” will be permanently deleted, together with its owner contact, photos and video. This cannot be undone.`,action:'Delete permanently',danger:true});if(!accepted)return;try{const result=await ctx.api.delete(p.id);await dashboard(result.cleanupFailed?'Listing deleted. Some unused media files could not be removed.':'Listing, owner contact and media deleted.');await ctx.onChange();}catch(error){toast(error.message);}}
const detailFields=[['land_sqm','Land size (m²)','number'],['max_guests','Maximum guests','number'],['minimum_duration','Minimum rental duration','text'],['available_from','Available from','date'],['availability_confirmed_on','Availability last confirmed','date'],['availability_notes','Availability notes','textarea'],['deposit_terms','Deposit & payment terms','textarea'],['electricity_terms','Electricity terms','textarea'],['water_terms','Water terms','textarea'],['pet_policy','Pet policy','text'],['other_terms','Other conditions','textarea'],['nearby_verified','Verified nearby places (only confirmed facts)','textarea'],['map_url','Owner-approved Google Maps link (optional)','url']];
function selectedOptions(values){return values.map(([value,label])=>`<option value="${value}">${label||value}</option>`).join('');}
function editorAreaOptions(groups) {
 return groups.map(([name, areas]) =>
  `<optgroup label="${esc(name)}">${areas.map(area => `<option value="${esc(area)}">${esc(area)}</option>`).join('')}</optgroup>`
 ).join('');
}
async function edit(property,startTab='basics'){const videoOnly=!!property&&startTab==='video';const p=property?structuredClone(property):{id:crypto.randomUUID(),title:'',offer:'rent',property_type:'Villa',location:'',price:'',price_period:'month',bedrooms:1,bathrooms:1,size_sqm:'',description:'',features:[],image_paths:[],status:'pending',featured:false,details:{}};editorState={p,isNew:!property,photos:(p.image_paths||[]).map((path,i)=>({path,preview:webImage(path,{admin:true}),alt:p.details?.photo_alt?.[i]||''})),uploaded:[],video:p.video_path?{path:p.video_path}:null,uploadedVideos:[],urls:[],hashes:new Set()};editorDirty=false;const dialog=$('#editor-dialog');
const areaChoices=areaGroups([...all.map(x=>x.location),p.location],{includeAll:true});
$('#editor-mount').innerHTML=`<div class="editor-header"><div><p class="eyebrow brand-label"><img class="brand-emblem" src="/brand-mark.png" width="40" height="33" alt=""><span>PHUKET LIVING · PROPERTY STUDIO</span></p><h2>${property?'Refine your':'A new'} <em>property.</em></h2></div><button class="icon-btn" id="editor-close" aria-label="Close editor">✕</button></div><div class="editor-tabs" role="tablist" aria-label="Property editor"><button type="button" role="tab" class="active" aria-selected="true" data-tab="basics" aria-controls="tab-basics">The essentials</button><button type="button" role="tab" aria-selected="false" data-tab="details" aria-controls="tab-details">Terms & details</button><button type="button" role="tab" aria-selected="false" data-tab="photos" aria-controls="tab-photos">Photos</button><button type="button" role="tab" aria-selected="false" data-tab="video" aria-controls="tab-video">Video</button><button type="button" role="tab" aria-selected="false" data-tab="owner" aria-controls="tab-owner">Owner contact</button></div><form id="editor-form" class="editor-form" novalidate><section id="tab-basics" role="tabpanel"><div class="form-grid"><label class="wide">Title<input name="title" maxlength="120" required></label><label>Listing type<select name="offer">${selectedOptions([['rent','For rent'],['sale','For sale']])}</select></label><label>Property type<select name="property_type">${selectedOptions(['Villa','Condo','Apartment','House','Land','Commercial'].map(x=>[x]))}</select></label><label>Area / neighborhood<select name="location" required><option value="">Select an area</option>${editorAreaOptions(areaChoices)}</select></label><label>Status<select name="status">${selectedOptions([['pending','Draft / pending'],['published','Published'],['rejected','Unpublished']])}</select></label><label>Price (THB)<input name="price" type="number" min="0.01" max="1000000000000" step="0.01" required></label><label>Price period<select name="price_period">${selectedOptions([['month','Per month'],['day','Per night'],['total','Total price']])}</select></label><label>Bedrooms (0 = studio)<input name="bedrooms" type="number" min="0" max="50" required></label><label>Bathrooms<input name="bathrooms" type="number" min="0" max="50" required></label><label>Interior size (m²)<input name="size_sqm" type="number" min="0.01" step="0.01"></label><label class="editor-featured"><input name="featured" type="checkbox"> Feature on the homepage</label><label class="wide">Full description · include reference code<textarea name="description" maxlength="5000" rows="9" required></textarea></label><label class="wide">Amenities · one per line<textarea name="features" rows="5" placeholder="Private pool&#10;Sea view&#10;Wi-Fi"></textarea></label></div></section><section id="tab-details" role="tabpanel" hidden><p class="hint">Leave unknown information blank. Only confirmed details are shown to visitors. Dates are informative and do not create a booking calendar.</p><div class="form-grid"><label>Furnishing<select name="d_furnishing"><option value="">Not specified</option><option>Fully furnished</option><option>Partly furnished</option><option>Unfurnished</option></select></label><label>Rental duration<select name="d_rental_term"><option value="">Not specified</option><option value="short">Short term</option><option value="long">Long term</option><option value="flexible">Flexible</option></select></label>${detailFields.map(([key,label,type])=>`<label class="${type==='textarea'?'wide':''}">${label}${type==='textarea'?`<textarea name="d_${key}" maxlength="2000" rows="3"></textarea>`:`<input name="d_${key}" type="${type}" ${type==='number'?'min="1" step="1"':''} ${type==='text'?'maxlength="200"':''}>`}</label>`).join('')}<label class="check wide"><input type="checkbox" name="d_available_now"> Owner has confirmed this property is available now</label><p class="hint wide">“Available now” is included in searches only when the confirmation date is within the last 30 days.</p></div></section><section id="tab-photos" role="tabpanel" hidden><p class="hint">No photo count limit for administrators. The first is the cover. Up to 8K (7680 × 4320 landscape or 4320 × 7680 portrait), 100 MB per uploaded photo. Describe what each photo shows for visitors using a screen reader. Use images you have permission to publish.</p><div class="photo-zone" id="photo-zone"><p>Drop photos here, or choose from your phone.</p><input id="editor-photo-input" type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Choose property photos"></div><div id="editor-previews" class="previews"></div><progress class="upload-progress" id="editor-progress" max="100" value="0" hidden></progress><p class="feedback" id="photo-feedback" role="status"></p></section><section id="tab-video" class="editor-video" role="tabpanel" hidden><h3>Property video</h3><p class="hint">One MP4 up to 100 MB. Choose your video, then tap ${videoOnly?'Save video':'Save property'}.</p><label><span id="editor-video-label">Choose video</span><input id="editor-video-input" type="file" accept="video/*,.mp4"></label><video id="editor-video-player" class="listing-video-player" controls playsinline preload="none" aria-label="Selected property video" hidden></video><div class="admin-toolbar"><button class="btn outline small" id="editor-video-remove" type="button" hidden>Remove video</button></div><p class="feedback" id="video-feedback" role="status"></p></section><section id="tab-owner" role="tabpanel" hidden><p class="hint">Private owner contact. These fields are visible only to authorized administrators.</p><label>Name<input name="owner_name" maxlength="100"></label><label>Email<input name="owner_email" type="email" maxlength="254"></label><label>Phone / WhatsApp<input name="owner_phone" type="tel" maxlength="40"></label><p id="owner-feedback" class="feedback" role="status">${property?'Loading owner contact…':'Add any contact details you have.'}</p></section><p class="feedback" id="editor-feedback" role="status"></p><div class="editor-actions"><button class="btn" type="submit">${videoOnly?'Save video':'Save property'} <svg class="arrow-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg></button><button class="btn outline" type="button" id="editor-preview">Preview</button><button class="text-button" type="button" id="editor-cancel">Cancel</button></div></form>`;
const f=$('#editor-form');for(const key of ['title','offer','property_type','price','price_period','bedrooms','bathrooms','size_sqm','description','status'])f.elements[key].value=p[key]??'';f.elements.features.value=(p.features||[]).join('\n');f.elements.featured.checked=Boolean(p.featured);for(const [key,value]of Object.entries(p.details||{}))if(f.elements['d_'+key]){const el=f.elements['d_'+key];if(el.type==='checkbox')el.checked=Boolean(value);else el.value=value;}f.oninput=()=>{editorDirty=true;};
let rentalPeriod = p.offer === 'rent' ? p.price_period : 'month';
function syncPeriod() {
 const sale = f.elements.offer.value === 'sale';
 f.elements.price_period.closest('label').hidden = sale;
 f.elements.price_period.value = sale ? 'total' : rentalPeriod;
}
f.elements.price_period.onchange = () => { rentalPeriod = f.elements.price_period.value; };
f.elements.offer.onchange = syncPeriod;
syncPeriod();
const currentAreaKey=areaOptionKey(p.location);
const currentArea=areaChoices.flatMap(([,areas])=>areas).find(area=>areaOptionKey(area)===currentAreaKey)??'';
f.elements.location.value=currentArea;
const contactFields=['name','email','phone'];
const ownerInputs=Object.fromEntries(contactFields.map(key=>[key,f.elements['owner_'+key]]));
const readContact=()=>Object.fromEntries(contactFields.map(key=>[key,ownerInputs[key].value.trim()]));
let loadedContact=property?null:readContact();
if(property)for(const input of Object.values(ownerInputs))input.readOnly=true;
function selectTab(name){$$('[data-tab]').forEach(b=>{const yes=b.dataset.tab===name;b.classList.toggle('active',yes);b.setAttribute('aria-selected',String(yes));b.tabIndex=yes?0:-1;});$$('[role=tabpanel]',f).forEach(s=>s.hidden=s.id!=='tab-'+name);}
if(videoOnly)$$('[data-tab]:not([data-tab=video])').forEach(tab=>{tab.hidden=true;});
$$('[data-tab]:not([hidden])').forEach((b,i,buttons)=>{b.onclick=()=>selectTab(b.dataset.tab);b.onkeydown=e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();const next=buttons[(i+(e.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length];next.click();next.focus();}};});
async function cancel(){if(saving||photoBusy||videoChecking){toast('Please wait until the current operation finishes.');return;}if(editorDirty&&!(await confirmAction({title:'Discard unsaved changes?',message:'Your listing changes and media selections have not been saved.',action:'Discard changes'})))return;await closeEditor();}
$('#editor-close').onclick=cancel;$('#editor-cancel').onclick=cancel;dialog.oncancel=e=>{e.preventDefault();cancel();};
function collect(){const data=Object.fromEntries(new FormData(f));
if(data.location===currentArea)data.location=p.location;
const details={...(p.details||{})};for(const [key]of [...detailFields,['furnishing'],['rental_term']]){const raw=data['d_'+key];if(raw)details[key]=['land_sqm','max_guests'].includes(key)?Number(raw):raw;else delete details[key];}details.available_now=f.elements.d_available_now.checked;if(details.available_now&&!details.availability_confirmed_on)throw Error('Add the date when availability was confirmed.');if(details.map_url&&!/^https:\/\/(www\.)?(google\.com\/maps|maps\.google\.com|maps\.app\.goo\.gl)\//.test(details.map_url))throw Error('Use a valid Google Maps link, or leave the map blank.');return {...data,id:p.id,features:data.features.split('\n').map(x=>x.trim()).filter(Boolean),image_paths:editorState.photos.filter(x=>x.path).map(x=>x.path),featured:f.elements.featured.checked,details};}
$('#editor-preview').onclick=()=>{try{preview({...p,...(videoOnly?{}:collect()),image_paths:[],previewPhotos:editorState.photos.map(x=>x.preview),video_path:editorState.video?.path,previewVideo:editorState.video?.preview});}catch(error){$('#editor-feedback').textContent=error.message;}};
$('#editor-photo-input').onchange=e=>addPhotos([...e.target.files]);const zone=$('#photo-zone');zone.ondragover=e=>{e.preventDefault();zone.classList.add('dragging');};zone.ondragleave=()=>zone.classList.remove('dragging');zone.ondrop=e=>{e.preventDefault();zone.classList.remove('dragging');addPhotos([...e.dataTransfer.files]);};
const videoInput=$('#editor-video-input'),videoNote=$('#video-feedback');
videoInput.onchange=async()=>{
 const file=videoInput.files[0];
 videoInput.value='';
 if(!file)return;
 videoChecking=true;
 videoInput.disabled=true;
 try{
  await validateVideoFile(file);
  URL.revokeObjectURL(editorState.video?.preview||'');
  editorState.video={file,preview:URL.createObjectURL(file)};
  editorDirty=true;
  renderEditorVideo(`${file.name} is ready. The video uploads when you save.`);
 }catch(error){videoNote.textContent=error.message;}
 finally{videoChecking=false;videoInput.disabled=false;}
};
$('#editor-video-remove').onclick=()=>{
 URL.revokeObjectURL(editorState.video?.preview||'');
 editorState.video=null;
 editorDirty=true;
 renderEditorVideo(p.video_path?'Video will be removed when you save.':'');
};
renderEditorVideo(p.video_path?'A video is attached. Use Preview to watch it.':'');
selectTab(startTab);
f.onsubmit=async e=>{e.preventDefault();if(saving||photoBusy||videoChecking)return;const note=$('#editor-feedback');if(videoOnly&&!editorState.video?.file&&!(p.video_path&&!editorState.video)){note.textContent='Choose a video or remove the attached video.';return;}const missing=videoOnly?null:$$('input:invalid,textarea:invalid,select:invalid',f)[0];if(missing){selectTab(missing.closest('[role=tabpanel]').id.slice(4));missing.reportValidity();return;}const contact=readContact();
const saveOwnerContact=!videoOnly&&loadedContact&&contactFields.some(key=>contact[key]!==loadedContact[key]);
const enabledControls = $$('button,input,textarea,select', f).filter(x => !x.disabled);
saving=true;enabledControls.forEach(x=>x.disabled=true);try{const input=videoOnly?{}:collectWithDisabled(f,collect);note.textContent='Preparing to save your property…';const newPhotos=editorState.photos.filter(x=>x.blob&&!x.path);const progress=$('#editor-progress');progress.hidden=!newPhotos.length;let done=0;for(const photo of newPhotos){note.textContent=`Uploading photo ${++done} of ${newPhotos.length}…`;const path=await ctx.api.upload(p.id,photo.blob);photo.path=path;editorState.uploaded.push(path);progress.value=Math.round(done/newPhotos.length*100);}input.image_paths=editorState.photos.map(x=>x.path);if(!videoOnly)input.details.photo_alt=editorState.photos.map(x=>x.alt?.trim()||'');
const video=editorState.video;
if(video?.file&&!video.path){
 if(!video.uploadPath){
  video.uploadPath=`${p.id}/${crypto.randomUUID()}.mp4`;
  editorState.uploadedVideos.push(video.uploadPath);
 }
 const showProgress=percent=>{note.textContent=percent===0?'Uploading video…':`Uploading video… ${percent}%`;};
 showProgress(0);
 try{await ctx.api.uploadVideo(video.uploadPath,video.file,showProgress);}catch(error){
  // A lost response can leave a completed upload in Storage.
  if(!await ctx.api.videoPreview(video.uploadPath).catch(()=>null))throw error;
 }
 video.path=video.uploadPath;
}
if(video||p.video_path)input.video_path=video?.path||null;
note.textContent='Saving property details…';let saved;if(videoOnly)saved=await ctx.api.saveVideo(p.id,input.video_path,p.updated_at);else if(editorState.isNew){try{saved=await ctx.api.create(p.id,input);}catch(error){const existing=await ctx.api.get(p.id,{admin:true}).catch(()=>null);if(!existing||existing.title!==input.title||existing.description!==input.description||(existing.video_path??null)!==(input.video_path??null))throw error;saved=existing;}editorState.isNew=false;}else saved=await ctx.api.save(p.id,input,p.updated_at);editorState.p=saved;let contactWarning='';if(saveOwnerContact){try{await ctx.api.saveContact(p.id,contact);}catch{contactWarning=' Property saved, but owner contact could not be saved. Reopen the owner contact tab to retry.';}}const removed=(p.image_paths||[]).filter(x=>!input.image_paths.includes(x));const videosToClean=[...editorState.uploadedVideos,p.video_path].filter(path=>path&&path!==saved.video_path);
const cleanup=await Promise.allSettled([
 ctx.api.cleanImages(p.id,[...removed,...editorState.uploaded.filter(x=>!input.image_paths.includes(x))]),
 ctx.api.cleanVideos(p.id,videosToClean),
]);
const cleanupWarning=cleanup.some(result=>result.status==='rejected')?' Some unused media files could not be removed.':'';
editorState.uploaded=[];editorState.uploadedVideos=[];editorDirty=false;saving=false;await closeEditor();await dashboard((videoOnly?(input.video_path?'Video saved.':'Video removed.'):'Property saved.')+contactWarning+cleanupWarning);await ctx.onChange();}catch(error){note.textContent=error.message;note.classList.add('error');}finally{saving=false;enabledControls.forEach(x=>x.disabled=false);}};
renderPhotos();dialog.showModal();
if(property){
 try{
  const contact=await ctx.api.contacts(p.id);
  if($('#editor-form')!==f)return;
  for(const key of contactFields){
   ownerInputs[key].value=contact?.[key]??'';
   ownerInputs[key].readOnly=false;
  }
  loadedContact=readContact();
  $('#owner-feedback').textContent='Add any contact details you have.';
 }catch(error){
  if($('#editor-form')===f)$('#owner-feedback').textContent=error.message;
 }
}
}
// Disabled fields are omitted by FormData; capture while controls are temporarily enabled.
function collectWithDisabled(form,collect){const disabled=$$('input,textarea,select',form).filter(x=>x.disabled);disabled.forEach(x=>x.disabled=false);try{return collect();}finally{disabled.forEach(x=>x.disabled=true);}}
async function addPhotos(files) {
  if (photoBusy || saving) return;
  const state=editorState, note=$('#photo-feedback');
  let added=0, duplicates=0;
  const failed=[];
  photoBusy=true;
  try {
    for (const [i,file] of files.entries()) {
      note.textContent=`Preparing photo ${i+1} of ${files.length}…`;
      try {
        const blob=await compressImage(file);
        const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))]
          .map(x=>x.toString(16).padStart(2,'0')).join('');
        if (state.hashes.has(hash)) { duplicates++; continue; }
        const preview=URL.createObjectURL(await compressPreview(blob));
        // A failed preview must leave this file eligible for a retry.
        state.hashes.add(hash);
        state.urls.push(preview);
        state.photos.push({blob,preview,hash});
        added++;
        editorDirty=true;
      } catch (error) {
        failed.push(file.name+' — '+error.message);
      }
    }
    note.textContent=[
      `${added} added. ${state.photos.length} photos ready. Changes upload when you save.`,
      duplicates ? `${duplicates} duplicates skipped.` : '',
      failed.length ? `${failed.length} could not be prepared. ${failed.join(' · ')}` : '',
    ].filter(Boolean).join(' ');
  } finally {
    photoBusy=false;
    $('#editor-photo-input').value='';
    renderPhotos();
  }
}
let dragged;function renderPhotos(){const photos=editorState.photos;$('#editor-previews').innerHTML=photos.map((photo,i)=>`<div class="photo-preview" draggable="true" data-photo="${i}"><img src="${esc(photo.preview)}" alt="Property photo ${i+1}" loading="lazy" decoding="async"><span>${i===0?'COVER PHOTO':`PHOTO ${i+1}`}${photo.blob?' · NEW':''}</span><div><button type="button" data-left="${i}" aria-label="Move photo ${i+1} left" ${i===0?'disabled':''}>←</button><button type="button" data-cover="${i}" aria-label="Use photo ${i+1} as cover" ${i===0?'disabled':''}>★</button><button type="button" data-right="${i}" aria-label="Move photo ${i+1} right" ${i===photos.length-1?'disabled':''}>→</button><button type="button" data-remove="${i}" aria-label="Remove photo ${i+1}" class="danger">×</button></div><label>Photo ${i+1} description<input class="photo-description" maxlength="160" data-photo-alt="${i}" value="${esc(photo.alt||'')}"></label></div>`).join('');$$('[data-photo-alt]').forEach(input=>input.oninput=()=>{photos[Number(input.dataset.photoAlt)].alt=input.value;editorDirty=true;});function move(from,to){if(saving||from===to||from<0||to<0||from>=photos.length||to>=photos.length)return;const [photo]=photos.splice(from,1);photos.splice(to,0,photo);editorDirty=true;renderPhotos();}$$('[data-left]').forEach(b=>b.onclick=()=>move(Number(b.dataset.left),Number(b.dataset.left)-1));$$('[data-right]').forEach(b=>b.onclick=()=>move(Number(b.dataset.right),Number(b.dataset.right)+1));$$('[data-cover]').forEach(b=>b.onclick=()=>move(Number(b.dataset.cover),0));$$('[data-remove]').forEach(b=>b.onclick=()=>{if(saving)return;const [removed]=photos.splice(Number(b.dataset.remove),1);if(removed.hash)editorState.hashes.delete(removed.hash);editorDirty=true;renderPhotos();});$$('[data-photo]').forEach(el=>{el.ondragend=()=>{dragged=null;};el.ondragstart=e=>{dragged=Number(el.dataset.photo);e.dataTransfer.effectAllowed='move';};el.ondragover=e=>e.preventDefault();el.ondrop=e=>{e.preventDefault();e.stopPropagation();const to=Number(el.dataset.photo);if(Number.isInteger(dragged)&&dragged!==to)move(dragged,to);dragged=null;};});}
function renderEditorVideo(message){
 const video=editorState.video,player=$('#editor-video-player');
 $('#editor-video-label').textContent=video?'Replace video':'Choose video';
 $('#editor-video-remove').hidden=!video;
 $('#video-feedback').textContent=message;
 player.hidden=!video?.preview;
 if(video?.preview)player.src=video.preview;
 else{player.removeAttribute('src');player.load();}
}
async function closeEditor(){
 if(editorState){
  const {p,uploaded,uploadedVideos,urls,video}=editorState;
  const cleanup=await Promise.allSettled([ctx.api.cleanImages(p.id,uploaded),ctx.api.cleanVideos(p.id,uploadedVideos)]);
  if(cleanup.some(result=>result.status==='rejected'))toast('Some unused uploads could not be removed.');
  urls.forEach(x=>URL.revokeObjectURL(x));
  if(video?.preview)URL.revokeObjectURL(video.preview);
 }
 editorDirty=false;$('#editor-dialog').close();$('#editor-mount').replaceChildren();editorState=null;
}
function preview(p){let d=$('#preview-dialog');if(!d){d=document.createElement('dialog');d.id='preview-dialog';d.className='editor-dialog';document.body.append(d);}const photos=p.previewPhotos||(p.image_paths||[]).map(path=>webImage(path,{admin:true}));d.innerHTML=`<div class="dialog-heading"><p class="eyebrow">PRIVATE PROPERTY PREVIEW</p><button class="icon-btn" id="preview-close" aria-label="Close preview">✕</button></div><p>${esc(p.location)} · ${esc(p.property_type)}</p><h2>${esc(cleanTitle(p.title)||'Your property title')}</h2>${photos[0]?`<img src="${esc(photos[0])}" alt="Property cover photo" class="preview-cover">`:''}${p.video_path||p.previewVideo?'<section class="listing-video"><h3>Property video</h3><video controls playsinline preload="none" aria-label="Property video preview"></video><p class="feedback" role="status"></p></section>':''}<h3>${price(p)} ${period(p)}</h3><p>${[...roomLabels(p), ...(p.size_sqm ? [p.size_sqm+' m²'] : [])].map(esc).join(' · ')}</p><p class="description">${esc(p.description)}</p><p>${(p.features||[]).map(esc).join(' · ')}</p><dl class="detail-terms">${Object.entries(p.details||{}).filter(([,v])=>v!==''&&v!=null).map(([k,v])=>`<div><dt>${esc(k.replace(/_/g,' '))}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="reference">REFERENCE: ${esc(ref(p))}</p>`;$('#preview-close').onclick=()=>d.close();d.onclose=()=>d.querySelector('video')?.pause();d.showModal();
const player=d.querySelector('video');
d.onclose=()=>{player?.pause();d.replaceChildren();};
if(player){
 const unavailable=()=>{player.nextElementSibling.textContent='This video preview is unavailable or cannot play on your device.';};
 player.addEventListener('error',unavailable);
 if(p.previewVideo)player.src=p.previewVideo;
 else ctx.api.videoPreview(p.video_path).then(src=>{if(player.isConnected&&d.open)player.src=src;}).catch(unavailable);
}}

window.addEventListener('beforeunload',e=>{if(editorDirty||saving){e.preventDefault();e.returnValue='';}});
