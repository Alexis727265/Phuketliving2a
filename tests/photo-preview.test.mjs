import test from 'node:test';
import assert from 'node:assert/strict';
import {card,esc} from '../ui.mjs';
import {webImage} from '../cloudflare/client.mjs';
import {rentalGuides,renderRentalGuide} from '../rental-guides.mjs';
import {swipeStep} from '../photo-preview.mjs';

const listing = {
  id:'villa', title:'Pool & Garden', property_type:'Villa', offer:'rent', location:'Chalong',
  image_paths:['a.jpg','b.jpg','c.jpg'], price:35000, price_period:'month',
  details:{photo_alt:['Pool','Garden "view"','Terrace <outside>']}
};

test('cards and rental guides expose every 720p photo, with only the cover requested', () => {
  for (const html of [card(listing), renderRentalGuide(rentalGuides[0],[listing],webImage,esc)]) {
    assert.equal(html.match(/<img [^>]* src="\/images\//g)?.length, 1);
    assert.match(html,/src="\/images\/a.jpg\?web=720"/);
    assert.match(html,/data-gallery-photos=/);
    assert.match(html,/b.jpg\?web=720/);
    assert.match(html,/Garden/);
    assert.match(html,/c.jpg\?web=720/);
    assert.match(html,/Terrace &lt;outside&gt;/);
    assert.equal((html.match(/<a class="card-media"[^>]*>([\s\S]*?)<\/a>/)[1].match(/<img /g)||[]).length,1);
    assert.doesNotMatch(html,/web=1080/);
    assert.match(html,/href="\/property\/villa"/);
    assert.match(html,/1 \/ 3/);
    assert.match(html,/aria-label="Previous photo"/);
    assert.match(html,/aria-label="Next photo"/);
    assert.doesNotMatch(html,/<a [^>]*class="card-media"[^>]*>[^]*?<button[^]*?<\/a>[^]*?class="photo-controls"/);
  }
  const lazy = card(listing,{deferPhoto:true});
  assert.doesNotMatch(lazy,/\ssrc="/);
  assert.match(lazy,/data-src="\/images\/a.jpg\?web=720"/);
});

test('empty and one-photo cards keep the ordinary link and no gallery controls', () => {
  for (const image_paths of [[],['a.jpg']]) {
    const html=card({...listing,image_paths});
    assert.match(html,/href="\/property\/villa" data-property="villa"/);
    assert.doesNotMatch(html,/photo-controls|data-photo=/);
  }
});

test('a horizontal flick advances once, while taps and vertical scrolls do not', () => {
  assert.equal(swipeStep(-32,2,360),1);
  assert.equal(swipeStep(62,-20,360),-1);
  assert.equal(swipeStep(-19,3,110),1);
  assert.equal(swipeStep(3,5,360),0);
  assert.equal(swipeStep(-34,-83,360),0);
  assert.equal(swipeStep(28,2,360),0);
});


test('admin-added galleries expose all photos after photo ten without eager downloads',()=>{
  const image_paths=Array.from({length:52},(_,i)=>'photo-'+(i+1)+'.jpg');
  for(const html of [card({...listing,image_paths}),renderRentalGuide(rentalGuides[0],[{...listing,image_paths}],webImage,esc)]){
    assert.match(html,/1 \/ 52/);
    assert.match(html,/photo-52.jpg\?web=720/);
    assert.equal((html.match(/<a class="card-media"[^>]*>([\s\S]*?)<\/a>/)[1].match(/<img /g)||[]).length,1);
    assert.equal(html.match(/<img [^>]* src="\/images\//g)?.length,1);
  }
});

test('swiping through a 52-photo card keeps only a small live image window',async()=>{
  const {enablePreviews}=await import('../photo-preview.mjs');
  const prior={document:globalThis.document,matchMedia:globalThis.matchMedia,navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator')};
  const pending=new Map(),nodes=[],requested=[];
  const makeImage=()=>{
    const attrs=new Map();
    return {dataset:{},hidden:false,naturalWidth:0,style:{},complete:false,
      set src(value){attrs.set('src',value);requested.push(value);this.naturalWidth=640;this.complete=true;},
      hasAttribute:name=>attrs.has(name),removeAttribute:name=>attrs.delete(name),
      decode:async()=>{},getAnimations:()=>[],remove(){nodes.splice(nodes.indexOf(this),1);},
      addEventListener(){},
    };
  };
  const cover=makeImage();cover.src='photo-1';nodes.push(cover);
  const count={textContent:'1 / 52'},controls={hidden:true};
  const link={querySelector(selector){return selector==='img'?cover:null;},insertBefore(img){nodes.push(img);},clientWidth:400};
  const box={dataset:{galleryPhotos:JSON.stringify(Array.from({length:52},(_,i)=>['photo-'+(i+1),'Photo '+(i+1)]))},
    querySelector(s){return {'.card-media':link,'.photo-position':count,'.photo-controls':controls}[s];},
    addEventListener(name,fn){if(!pending.has(name))pending.set(name,fn);},
    setAttribute(){},removeAttribute(){},isConnected:true};
  controls.parentElement=box;
  const root={querySelectorAll:()=>[controls]};
  try{
    globalThis.document={createElement:makeImage};
    globalThis.matchMedia=query=>({matches:query.includes('reduced-motion')});
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{connection:{saveData:true}}});
    enablePreviews(root);
    assert.equal(nodes.length,1);
    assert.deepEqual(requested,['photo-1']);
    for(let i=2;i<=52;i++){
      pending.get('click')({target:{closest:()=>({dataset:{step:'1'}})}});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(count.textContent,i+' / 52');
      assert.ok(nodes.length<=4);
    }
    assert.equal(requested.at(-1),'photo-52');
    pending.get('click')({target:{closest:()=>({dataset:{step:'1'}})}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(count.textContent,'1 / 52');
    assert.ok(nodes.length<=4);
  }finally{
    if(prior.document===undefined)delete globalThis.document;else globalThis.document=prior.document;
    if(prior.matchMedia===undefined)delete globalThis.matchMedia;else globalThis.matchMedia=prior.matchMedia;
    if(prior.navigator)Object.defineProperty(globalThis,'navigator',prior.navigator);else delete globalThis.navigator;
  }
});
