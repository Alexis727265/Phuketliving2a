const analyticsPreference = 'phuket-living-analytics-v1';
const analyticsScript = 'https://static.cloudflareinsights.com/beacon.min.js';
const form = document.querySelector('#analytics-choices');

function readPreference() {
  try {
    return localStorage.getItem(analyticsPreference) === 'allowed';
  } catch {
    return false;
  }
}

if (form) {
  const status = form.querySelector('[role="status"]');
  const updateStatus = () => {
    status.textContent = readPreference() ? 'Optional analytics is on.' : 'Optional analytics is off.';
  };
  updateStatus();
  form.addEventListener('submit', event => {
    event.preventDefault();
    const allowed = event.submitter?.value === 'allow';
    try {
      if (allowed) localStorage.setItem(analyticsPreference, 'allowed');
      else localStorage.removeItem(analyticsPreference);
      updateStatus();
    } catch {
      status.textContent = 'Your browser blocked storage. Optional analytics stays off.';
    }
  });
}

// The policy page handles preferences locally and sends no analytics requests.
const publicPage = location.pathname === '/' || location.pathname === '/index.html' || location.pathname.startsWith('/property/');
if (publicPage && readPreference()) {
  const beacon = document.createElement('script');
  beacon.src = analyticsScript;
  beacon.referrerPolicy = 'no-referrer';
  beacon.dataset.cfBeacon = JSON.stringify({
    token: 'c00182d0464040bb825fc13d78cca4ab',
    spa: false,
  });
  document.head.append(beacon);
}
