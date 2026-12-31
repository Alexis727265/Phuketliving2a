export const priceOnRequest = p =>
  (p.offer === 'rent' && p.price_period === 'day' && Number(p.price) === 99) ||
  (Number(p.price)<100 && /price\s+on\s+request|DM\s+for\s+rental\s+rates/i.test(p.description||''));
export const displayPrice = p => priceOnRequest(p)?'Price on request':'฿'+Number(p.price).toLocaleString('en-US',{maximumFractionDigits:2});
export const displayPeriod = p => priceOnRequest(p)||p.offer==='sale'?'':p.price_period==='month'?'/ month':p.price_period==='day'?'/ night':'total';

// Short-stay quotes are display-only. Keep the advertised price used for
// filters, sorting, structured data and long-term pricing unchanged.
const shortTerm = /\bshort[\s–—-]*term\b|\bholiday(?:\s+season|\s+rentals?|\s+stays?)?\b|\b(?:nightly|daily|weekly)\s*(?:rent(?:al)?|rates?|stays?)\b/i;
const longTerm = /\blong[\s–—-]*term\b|\b(?:yearly|annual)\b|\b(?:\d+|one|two)[\s-]*years?\b/i;
const monthDuration = /\b(\d+|one|two|three|four|five|six|twelve)(?:\s*(?:–|—|-|to)\s*(\d+|two|three|four|five|six|twelve))?\s*[- ]?months?\b/gi;
const numberWord = w => ({one:1,two:2,three:3,four:4,five:5,six:6,twelve:12})[String(w).toLowerCase()] || Number(w);
const season = /\b(?:high|low|peak|mid|prime|festive|holiday|summer|winter)\s*[- ]?season\b|\b(?:Christmas|New Year|January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i;
const perMonth = /(?:\/\s*|per\s+|a\s+)month\b|\bmonthly\b/i;
const currency = /(?:฿|US\$|USD\s*|THB\s*|€|EUR\s*|£|GBP\s*|\$)\s*\d|\d(?:[\d,.]*\s*[kKmM])?\s*(?:THB|baht|USD|EUR|GBP|฿)\b/i;
const barePrice = /\b(?:\d{1,3}(?:,\d{3})+|(?!(?:19|20)\d{2}\b)\d{4,}|\d+(?:\.\d+)?\s*[kK])\b/;
const onRequest = /\b(?:price|rates?|pricing)\s*(?:and dates\s*)?(?:(?:are|is)\s+)?(?:[—–:-]\s*)?(?:up)?on request\b/i;
const excluded = /\b(?:deposit|cleaning|housekeeping|laundry|linen|electricity|water|utilities|wifi|wi-fi|fees?|charges?|commission|allowance|extra bed|furniture package|maintenance|key card|pest.control|insurance|mortgage|yield|rental income|capital gain)\b/i;
const contact = /^(?:REF(?:ERENCE)?\s*:|WhatsApp\b|contact\b|message\b|DM\b|send\b|ask\b)/i;
const sale = /\b(?:for sale|sale price|asking price|purchase price|resale|selling price)\b/i;
const rentCue = /\brent(?:al|s)?\b|\bstays?\b|\blease\b|\bcontracts?\b|\brate(?:s)?\b/i;
const heading = line => line.length <= 75 && !currency.test(line) && !barePrice.test(line) &&
  (line === line.toUpperCase() || /:\s*$/.test(line));
const cleanLine = line => line.replace(/^[\s\p{Extended_Pictographic}\uFE0F\u200D•●▪*–—-]+/u,'').replace(/\s+/g,' ').trim();

// Use the actual wording instead of guessing exchange rates, durations or
// converting fixed-stay totals into monthly rates. A conservative matcher
// deliberately skips uncertain amounts and service charges.
export function shortTermRates(property) {
  if (!property?.description || typeof property.description !== 'string') return [];
  const rates = [];
  const seen = new Set();
  const shortListing = property.offer === 'rent' && (property.details?.rental_term === 'short' ||
    (shortTerm.test(property.description) && !longTerm.test(property.description) &&
      ![...property.description.matchAll(monthDuration)].some(m=>numberWord(m[2]||m[1])>=6)));
  let section = '';
  let prior = '';
  // A slash can join an amount to its duration ("350,000 THB / 1 month").
  // Only split before a new quote, keeping the unit attached to the price.
  const lines = property.description.split(/\r?\n|;|,(?=\s*(?:long[ -]?term|short[ -]?term|annual|yearly)\b)/i);
  const separator = /\s*•\s*|\s+[|/]\s+(?=(?:short[ -]?term|long[ -]?term)\b|\d+[- ]months?\b(?=\s*(?:[:–—-]|stay\b|lease\b|contract\b|฿|\d)))/i;
  const quotes = lines.flatMap(raw=>{
    const line = raw.replace(/^\s*•\s*/,'');
    return heading(cleanLine(line)) ? [line] : line.split(separator);
  });
  for (const raw of quotes) {
    const line = cleanLine(raw);
    if (!line) { section = ''; prior = ''; continue; }
    if (contact.test(line)) { section = ''; prior = ''; continue; }
    if (heading(line)) {
      section = line;
      prior = '';
      continue;
    }
    // Keep each quote attached to its qualification; never turn a quoted fee
    // or a sale amount into rent, even if it occurs under a rental heading.
    const hasMoney = currency.test(line);
    const shortHere = shortTerm.test(line) && !longTerm.test(line);
    const shortSection = shortTerm.test(section) && !longTerm.test(section) && !excluded.test(section);
    const longHere = longTerm.test(line) || (longTerm.test(section) && !/\bshort[\s–—-]*(?:term\s*)?(?:&|and|\/)\s*long[\s–—-]*term\b/i.test(section));
    const durations = [...line.matchAll(monthDuration)].map(m=>numberWord(m[2]||m[1]));
    const brief = durations.length && durations.every(n=>n>=1&&n<=3);
    const longer = durations.some(n=>n>=6);
    const seasonal = season.test(line) || season.test(section);
    const nightly = /\d[\d,.]*\s*(?:[kK]|THB|baht|USD|EUR|GBP)?\s*(?:\/\s*|per\s+|a\s+)(?:night|day|week)\b/i.test(line) ||
      /\b(?:nightly|daily|weekly)\s*(?:rent(?:al)?|rates?|stays?|[—–:-])\b/i.test(line) ||
      /^(?:nightly|daily|weekly)\b/i.test(line);
    const monthly = perMonth.test(line);
    const clearlyShort = shortHere || (!longHere && !longer && (shortSection || brief || nightly ||
      (seasonal && (monthly || hasMoney)) || (shortListing && (monthly || (hasMoney && rentCue.test(section))))));
    const rentalEvidence = property.offer === 'rent' || shortHere || shortSection || nightly ||
      rentCue.test(line) || rentCue.test(section);
    // A line consisting of a price directly after a short-stay rate label.
    const priorShort = shortTerm.test(prior) && !longTerm.test(prior) && !excluded.test(prior) &&
      /(?:price|rate|rental|stay)\s*:?$/i.test(prior);
    const sectionExcluded = excluded.test(section) || sale.test(section) && !rentCue.test(section);
    const explicitRentLine = shortHere || nightly || brief || (monthly && rentCue.test(line));
    // Permit included utilities after the rent (e.g. 'with Wi-Fi included'),
    // but reject lines whose subject is an extra or deposit.
    const moneyIndex = line.search(currency);
    const chargeLabel = moneyIndex >= 0 ? line.slice(0,moneyIndex) : line;
    const chargeAfterPrice = /(?:\/|per\s+)(?:unit|kwh|service|person|visit|item|pet)\b/i.test(line);
    const isExtra = excluded.test(chargeLabel) || chargeAfterPrice || /\b(?:deposit|upfront|rent in advance)\b/i.test(line) || (excluded.test(line) && !explicitRentLine &&
      !shortSection && !seasonal && !monthly);
    if (!sale.test(line) && !isExtra && line.length <= 220 &&
      (!sectionExcluded || explicitRentLine) && rentalEvidence &&
      (clearlyShort || (priorShort && !longHere && !longer)) &&
      (hasMoney || (barePrice.test(line) && (explicitRentLine || shortSection || priorShort) && !/\b(?:sq\.?\s*m|sqm|m²|km|bedrooms?|bathrooms?|guests?|metres?)\b/i.test(line)) ||
        (onRequest.test(line) && (shortHere || shortSection || nightly || !!brief)))) {
      // For a bare quote under a short-stay heading, retain the heading.
      const quote = priorShort && !clearlyShort ? prior + ': ' + line : line;
      const key = quote.toLowerCase().replace(/\s+/g,' ');
      if (!seen.has(key)) { seen.add(key); rates.push(quote); }
    }
    prior = line;
  }
  return rates;
}

export function shortTermPriceMarkup(property, escape) {
  const rates = shortTermRates(property);
  if (!rates.length) return '';
  const row = rate => '<li>'+escape(rate)+'</li>';
  const initial = rates.slice(0,2).map(row).join('');
  const more = rates.length > 2 ? '<details class="short-term-more"><summary>More short-term rates ('+(rates.length-2)+')</summary><ul>'+rates.slice(2).map(row).join('')+'</ul></details>' : '';
  return '<div class="short-term-prices"><p class="short-term-heading">Short-term rates</p><ul>'+initial+'</ul>'+more+'</div>';
}
