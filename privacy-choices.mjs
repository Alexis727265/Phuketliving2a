const preferenceKey = 'phuket-living-analytics-v2';
const preferenceDuration = 180 * 24 * 60 * 60 * 1000;
const choices = document.querySelector('#analytics-choices');

function allowsAnalytics() {
  try {
    const choice = JSON.parse(localStorage.getItem(preferenceKey));
    const age = Date.now() - choice?.savedAt;
    if (!choice) return false;
    if (!Number.isFinite(choice.savedAt) || age < 0 || age >= preferenceDuration) {
      localStorage.removeItem(preferenceKey);
      return false;
    }
    return choice.value === 'allow';
  } catch {
    return false;
  }
}

if (choices) {
  const buttons = choices.querySelectorAll('[data-analytics]');
  const english = choices.querySelector('[data-status="en"]');
  const thai = choices.querySelector('[data-status="th"]');
  function showStatus(saved = true) {
    const allowed = allowsAnalytics();
    const current = allowed ? 'allow' : 'deny';
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.analytics === current));
    }
    english.textContent = allowed ? 'Optional analytics is on.' : 'Optional analytics is off.';
    thai.textContent = allowed ? 'เปิดการวิเคราะห์แบบเลือกได้' : 'ปิดการวิเคราะห์แบบเลือกได้';
    if (!saved) {
      english.textContent += ' Your browser blocked the change. You can clear this site’s browser data to reset your choice.';
      thai.textContent += ' เบราว์เซอร์ไม่อนุญาตให้บันทึกการเปลี่ยนแปลง คุณสามารถล้างข้อมูลเว็บไซต์เพื่อรีเซ็ตตัวเลือกได้';
    }
  }
  for (const button of buttons) {
    button.disabled = false;
    button.addEventListener('click', () => {
      try {
        localStorage.setItem(preferenceKey, JSON.stringify({
          value: button.dataset.analytics,
          savedAt: Date.now(),
        }));
        showStatus();
      } catch {
        showStatus(false);
      }
    });
  }
  showStatus();
  window.addEventListener('pageshow', () => showStatus());
  window.addEventListener('storage', event => {
    if (event.key === preferenceKey || event.key === null) showStatus();
  });
}

const publicPage = ['/', '/index.html'].includes(location.pathname)
  || /^\/from\/(whatsapp|facebook|instagram)$/.test(location.pathname)
  || /^\/property\/[a-f\d-]{36}\/?$/i.test(location.pathname);
if (location.hostname === 'phuketliving.cc.cd' && publicPage && !location.search && allowsAnalytics()) {
  const beacon = document.createElement('script');
  beacon.type = 'module';
  beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  beacon.referrerPolicy = 'origin';
  beacon.dataset.cfBeacon = JSON.stringify({
    token: 'e62dfb0079f4489598c787c3e5bfb924',
    spa: false,
  });
  document.head.append(beacon);

  // Reload an already measured page when consent changes in another tab or
  // when the browser restores the page from its back-forward cache.
  const checkConsent = () => {
    if (!allowsAnalytics()) location.reload();
  };
  window.addEventListener('storage', event => {
    if (event.key === preferenceKey || event.key === null) checkConsent();
  });
  window.addEventListener('pageshow', checkConsent);
}
