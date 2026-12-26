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
    assert.match(html,/hidden data-photo="\/images\/b.jpg\?web=720" alt="Garden &quot;view&quot;"/);
    assert.match(html,/hidden data-photo="\/images\/c.jpg\?web=720" alt="Terrace &lt;outside&gt;"/);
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
    assert.match(html,/hidden data-photo="\/images\/photo-52.jpg\?web=720"/);
    assert.equal(html.match(/<img [^>]* src="\/images\//g)?.length,1);
  }
});
