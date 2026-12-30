import test from 'node:test';
import assert from 'node:assert/strict';
import {shortTermRates,shortTermPriceMarkup,displayPrice,displayPeriod} from '../pricing.mjs';
import {card,esc} from '../ui.mjs';
import {renderRentalGuide,rentalGuides} from '../rental-guides.mjs';
const rent=(description,details={})=>({offer:'rent',price:32000,price_period:'month',description,details});
test('a short monthly stay appears alongside the original yearly price',()=>{
  const p=rent('💰 65,000 THB – 1 month\n💰 32,000 THB/month – 1-year contract');
  assert.deepEqual(shortTermRates(p),['65,000 THB – 1 month']);
  assert.equal(displayPrice(p),'฿32,000');
  assert.equal(displayPeriod(p),'/ month');
});
test('reads monthly, weekly, nightly and seasonal rate quotes as written',()=>{
  const p=rent('💰 SHORT-TERM RENTAL\n• 1-month stay — ฿88,000\n• Weekly — ฿15,000/week\n• Christmas & New Year — ฿8,000–฿15,000/night\n\n🔑 LONG-TERM RENTAL\n• Monthly rental — ฿30,000/month');
  assert.deepEqual(shortTermRates(p),['1-month stay — ฿88,000','Weekly — ฿15,000/week','Christmas & New Year — ฿8,000–฿15,000/night']);
  assert.match(shortTermPriceMarkup(p,esc),/More short-term rates \(1\)/);
});
test('preserves USD and fixed totals and does not manufacture a unit',()=>{
  assert.deepEqual(shortTermRates(rent('Short-term: 180,000 THB\nLong-term: 150,000 THB')),['Short-term: 180,000 THB']);
  assert.deepEqual(shortTermRates(rent('From US$5,800 per night, rising to US$15,000 on peak dates.')),['From US$5,800 per night, rising to US$15,000 on peak dates.']);
  assert.deepEqual(shortTermRates(rent('Short term: 65k/month | Long-term: 32k/month')),['Short term: 65k/month']);
});
test('recognizes one to three month contracts but not explicit long-term prices',()=>{
  assert.deepEqual(shortTermRates(rent('• 12-month lease — ฿45,000/month\n• 6-month lease — ฿55,000/month\n• 3-month peak-season lease — ฿65,000/month')),['3-month peak-season lease — ฿65,000/month']);
  assert.deepEqual(shortTermRates(rent('LONG-TERM RENTAL\n• 3-month contract — ฿500,000/month\n• Monthly rental — ฿450,000/month')),[]);
});
test('excludes deposits, service fees, sale amounts and ambiguous dates',()=>{
  const p=rent('SHORT-TERM RENTAL\n• Short-term stays available in November–December 2026 at a special rate\n• Electricity allowance of ฿600/day\n• Daily basic cleaning: ฿30,000/month\n• ฿150,000 upfront, covering two months’ rent in advance and a one-month security deposit\n• Sale price — ฿5,900,000\n• Cleaning ฿2,000/week\n• 6-month lease — ฿40,000/month\n• Security deposit — ฿5,000\n• 1-month stay — ฿55,000');
  assert.deepEqual(shortTermRates(p),['1-month stay — ฿55,000']);
  assert.deepEqual(shortTermRates(rent('฿23,000/month at the resort, with cleaning twice a week included.')),[]);
  assert.deepEqual(shortTermRates({...rent('Common area fee — approx. ฿2,606/month per unit'),offer:'sale'}),[]);
});
test('explicit price on request remains a quote, no invented rate',()=>{
  assert.deepEqual(shortTermRates(rent('• Short-term rental — Rates on request\n• Long-term rental — ฿30,000/month')),['Short-term rental — Rates on request']);
  assert.deepEqual(shortTermRates(rent('💰 HOLIDAY RENTAL\n• Price on request')),['Price on request']);
  assert.deepEqual(shortTermRates(rent('Long-term rental only. Price on request.')),[]);
});
test('cards and rental guides render escaped rates for all current and future listings',()=>{
  const p={...rent('Short-term: ฿65,000/month <script>alert(1)</script>'),id:'test',title:'Patong Hill',location:'Patong',property_type:'Condo',image_paths:[],features:[]};
  const html=card(p);
  assert.match(html,/Short-term rates/);
  assert.match(html,/฿65,000\/month &lt;script&gt;/);
  assert.match(html,/฿32,000/);
  assert.doesNotMatch(html,/<script>alert/);
  assert.match(renderRentalGuide(rentalGuides[0],[p],()=>'',esc),/Short-term rates/);
  assert.doesNotMatch(card({...p,description:'12-month lease — ฿32,000/month'}),/short-term-prices/);
});

test('slash-separated monthly quotes keep their duration and ignore the annual price',()=>{
  const p=rent('💰 350,000 THB / 1 month\n💰 180,000 THB / month (yearly contract)');
  assert.deepEqual(shortTermRates(p),['350,000 THB / 1 month']);
  assert.deepEqual(shortTermRates(rent('1 month: 55,000 THB / 3 months: 42,000 THB/month')),
    ['1 month: 55,000 THB','3 months: 42,000 THB/month']);
});

test('a shared short- and long-term heading still exposes the three-month rate',()=>{
  for(const heading of ['SHORT- AND LONG-TERM RENTAL RATES','SHORT & LONG-TERM RENTAL','SHORT-TERM / LONG-TERM RENTAL']){
    const p=rent(heading+'\n• 12-month lease — ฿45,000/month\n• 6-month lease — ฿55,000/month\n• 3-month peak-season lease — ฿65,000/month');
    assert.deepEqual(shortTermRates(p),['3-month peak-season lease — ฿65,000/month'],heading);
  }
});
