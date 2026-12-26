// The cover keeps its normal loading policy. Only an explicit request from the
// preview controller can turn an alternate's data-photo into a network request.
export function cardPhotos({paths, image, alt, escape, href, title, defer = false, propertyId, tag = ''}) {
  const photos = paths;
  const gallery = photos.length > 1;
  // URLs and alt text are inert metadata. Only the cover is a real image
  // until a swipe controller needs another one, even for a 100-photo card.
  const images = photos.length
    ? `<img ${defer?'loading="lazy" data-src':'loading="lazy" src'}="${escape(image(photos[0]))}" alt="${escape(alt(0))}" width="640" height="450" decoding="async" draggable="false">`
    : '';
  const metadata = gallery ? escape(JSON.stringify(photos.map((path,i)=>[image(path),alt(i)]))) : '';
  const property = propertyId ? ` data-property="${escape(propertyId)}"` : '';
  const link = `<a class="card-media" href="${escape(href)}"${property} aria-label="View ${escape(title)}">${images}${tag ? `<span class="card-tag">${escape(tag)}</span>` : ''}</a>`;
  if (!gallery) return link;
  return `<div class="card-photos" data-gallery-photos="${metadata}" role="group" aria-label="${escape(title)} photos">${link}
    <div class="photo-controls" hidden>
      <button type="button" aria-label="Previous photo" data-step="-1"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5"/></svg></button>
      <span class="photo-position" aria-live="polite" aria-atomic="true">1 / ${photos.length}</span>
      <button type="button" aria-label="Next photo" data-step="1"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5"/></svg></button>
    </div></div>`;
}
