import {cardPhotos} from './card-photos.mjs';
import {displayPeriod, displayPrice, shortTermPriceMarkup} from './pricing.mjs';

export const homepageTitle = 'Phuket Property for Rent & Sale | Phuket Living';
export const homepageDescription = 'Find condos, apartments, houses and pool villas for rent or sale in Phuket. Browse monthly rentals in Patong, Kata, Karon, Bang Tao, Rawai and more.';

const monthlyRentals = {
  path: '/rentals',
  label: 'All monthly rentals',
  heading: 'Monthly rentals in Phuket',
  description: 'Compare Phuket condos, apartments, houses and pool villas with monthly rates. Browse by neighborhood, budget and property type, then inquire about your dates.',
  advice: 'Pick an area around the trips you will make most often, such as commuting, school runs or going to the beach. Confirm the minimum stay and ask for a quote for your exact dates. The monthly amount may depend on the lease length or season.',
};

const areas = [
  {
    slug: 'patong', name: 'Patong',
    description: 'Browse monthly condos, apartments and homes for rent in Patong, Phuket. Compare the beach area, central streets and hillside buildings for a longer stay.',
    advice: 'If you plan to walk to the beach or shops, check the route from the actual building entrance. For hillside condos, ask about the steepest part of the route and where you can park. If you work from home, visit late in the day to get a feel for street noise.',
  },
  {
    slug: 'kata', name: 'Kata', names: ['Kata', 'Kata Noi'],
    description: 'Find monthly rentals around Kata and Kata Noi, Phuket. Compare condos, apartments and houses by price, bedrooms and location before arranging a viewing.',
    advice: 'Kata and Kata Noi have separate beaches. Check which one you can reach easily from the property and whether the walk involves a hill. If you are bringing a car, check building parking before you book a viewing.',
  },
  {
    slug: 'karon', name: 'Karon',
    description: 'Explore monthly rentals in Karon, Phuket. Compare condos, apartments and homes, then check the route to the beach and confirm rates for your dates.',
    advice: 'Karon Beach stretches along the bay, so the end of the beach nearest the property matters for day-to-day travel. For a hillside unit, ask how you would get home with groceries and whether the building has a lift.',
  },
  {
    slug: 'bang-tao', name: 'Bang Tao', names: ['Bang Tao', 'Laguna', 'Layan'],
    description: 'Browse monthly condos and villas around Bang Tao, Laguna and Layan. Compare Phuket listings before asking for an exact quote or arranging a viewing.',
    advice: 'Decide whether you want to be closer to the beach, the shops around Boat Avenue or farther north toward Layan. When comparing a condo and a pool villa, ask which fees are included and who handles pool and garden maintenance.',
  },
  {
    slug: 'cherngtalay', name: 'Cherngtalay',
    description: 'Find rooms, apartments and homes for monthly rent in Cherngtalay, also called Choeng Thale. Compare advertised rents and ask what is included in the lease.',
    advice: 'Check the exact address if you want to be near Blue Tree, Boat Avenue or Laguna. For smaller apartments and rooms, ask about separate water and electricity rates, the deposit and whether parking is included.',
  },
  {
    slug: 'rawai', name: 'Rawai', names: ['Rawai', 'Sai Yuan', 'Nai Harn'],
    description: 'Explore monthly apartments, houses and pool villas in Rawai, Sai Yuan and Nai Harn. Compare rents and property details before arranging a viewing.',
    advice: 'Compare the Rawai waterfront, Sai Yuan and Nai Harn by the places you expect to visit often. If you are considering a pool villa, check how pool maintenance is handled and whether the owner accepts pets before arranging a viewing.',
  },
  {
    slug: 'chalong', name: 'Chalong',
    description: 'Browse houses, condos and pool villas with monthly rates in Chalong, Phuket. Compare living space, parking and rental terms before arranging a viewing.',
    advice: 'If you are choosing Chalong for a school run, gym or marina commute, check the route at the time you will actually travel. For a house, confirm whether parking is private and which maintenance costs are in the rent.',
  },
];

export const rentalGuides = [
  monthlyRentals,
  ...areas.map(area => ({
    ...area,
    path: '/rentals/' + area.slug,
    label: area.name,
    heading: `Monthly rentals in ${area.name}, Phuket`,
    names: area.names ?? [area.name],
  })),
  {
    path: '/rentals/under-50000-thb',
    label: 'Under ฿50,000 per month',
    heading: 'Phuket rentals under ฿50,000 per month',
    description: 'Compare Phuket condos, apartments and other rentals advertised below ฿50,000 per month. Ask for the full price for your dates, including any extra fees.',
    advice: 'Compare the total monthly cost as well as the rent. Ask about utilities, internet and cleaning, and confirm the deposit and minimum stay. A rate based on a longer lease may differ from the rate for a single month.',
    max: 49999.99,
  },
];

const guideLinks = current => rentalGuides.filter(guide => guide.path !== current)
  .map(guide => `<li><a class="text-link" href="${guide.path}">${guide.label}</a></li>`).join('');

export function guideDirectory(current) {
  return `<h2>Browse Phuket rentals by area or budget</h2><ul class="check-list">${guideLinks(current)}</ul>`;
}

function listingCard(listing, image, escape) {
  const href = `/property/${encodeURIComponent(listing.id)}`;
  const title = escape(listing.title);
  const photos = listing.image_paths?.length ? cardPhotos({
    paths:listing.image_paths, image, escape, href, title:listing.title,
    alt:i=>listing.details?.photo_alt?.[i] || `${listing.title} – property photo ${i+1}`
  }) : '';
  const shortRates = shortTermPriceMarkup(listing, escape);
  return `<article class="property-card">
    ${photos}
    <div class="card-body">
      <p class="card-location">${escape(listing.location)} · ${escape(listing.property_type)}</p>
      <h3 class="card-title"><a href="${href}">${title}</a></h3>
      ${shortRates}
      <p class="card-price">${shortRates?'<span class="listed-rate-label">Listed rate</span>':''}${escape(displayPrice(listing))} <small>${displayPeriod(listing)}</small></p>
    </div>
  </article>`;
}

export function renderRentalGuide(guide, listings, image, escape) {
  const path = new URLSearchParams({offer: 'rent', period: 'month'});
  for (const name of guide.names ?? []) path.append('area', name);
  if (guide.max) path.set('max', guide.max);
  const filteredSearch = escape(`/?${path}#explore`);
  const results = listings.length
    ? `<div class="property-grid">${listings.map(listing => listingCard(listing, image, escape)).join('')}</div>`
    : '<p>There are currently no published listings matching these filters. Browse other areas or contact us with your dates and budget.</p>';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content=""><meta property="og:title" content=""><meta property="og:description" content=""><meta property="og:type" content="website"><title>Phuket Living</title>
<link rel="icon" href="/brand-mark.png" type="image/png"><link rel="stylesheet" href="/styles.css"><script type="module" src="/photo-preview.mjs"></script></head>
<body><a class="skip" href="#main">Skip to content</a>
<header class="site-header"><a class="brand" href="/" aria-label="Phuket Living home"><img class="brand-mark" src="/brand-mark.png" width="57" height="46" alt=""><span>Phuket Living</span></a><a class="text-link" href="/#contact">Contact</a></header>
<main id="main" tabindex="-1">
  <section class="detail-wrap" aria-labelledby="rental-heading">
    ${guide.path === '/rentals' ? '' : '<p><a href="/rentals">All Phuket monthly rentals</a></p>'}
    <h1 id="rental-heading">${escape(guide.heading)}</h1><p>${escape(guide.description)}</p><p>${escape(guide.advice)}</p>
    <p><a class="btn" href="/#contact">Ask about your dates</a></p>
  </section>
  <section class="section" aria-labelledby="rental-listings"><h2 id="rental-listings">Monthly rental listings</h2>
    ${results}
    <p><a class="text-link" href="${filteredSearch}">See all matching properties and filters</a></p>
  </section>
  <section class="section">${guideDirectory(guide.path)}</section>
</main>
<footer><div class="footer-bottom"><a href="/">Phuket Living</a><div class="footer-legal"><a href="/privacy">Privacy Policy</a><a href="/terms">Terms &amp; Conditions</a><a href="/cookies">Cookie Policy</a><a href="/cookies#analytics-settings">Cookie settings</a><a href="/refunds">Refund Policy</a></div></div></footer>
</body></html>`;
}
