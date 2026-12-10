import {imageUrl} from './cloudflare/client.mjs';

export const heroPhotoCredit = image => `<p class="footer-photo-credit"><a href="${image}">Homepage hero photo</a> (aerial view of Phuket’s west coast) · Maksim Romashkin on Pexels.</p>`;

export const discoveryPhoto=key=>imageUrl('branding/discovery-'+key+'-20261117.jpg');
export const discoveryAreas=[
  {
    "area": "Bang Tao",
    "name": "Bang Tao",
    "key": "bang-tao",
    "caption": "Bang Tao Beach",
    "alt": "Bang Tao Beach, Phuket"
  },
  {
    "area": "Rawai",
    "name": "Rawai",
    "key": "rawai",
    "caption": "Rawai Beach",
    "alt": "Rawai Beach, Phuket"
  },
  {
    "area": "Thalang",
    "name": "Thalang",
    "key": "thalang",
    "caption": "Wat Phra Thong",
    "alt": "Wat Phra Thong, Phuket"
  },
  {
    "area": "Patong",
    "name": "Patong",
    "key": "patong",
    "caption": "Patong Beach",
    "alt": "Patong Beach, Phuket"
  },
  {
    "area": "Kamala",
    "name": "Kamala",
    "key": "kamala",
    "caption": "Kamala Beach",
    "alt": "Kamala Beach, Phuket"
  },
  {
    "area": "Kata",
    "name": "Kata",
    "key": "kata",
    "caption": "Kata Beach",
    "alt": "Kata Beach, Phuket"
  },
  {
    "area": "Chalong",
    "name": "Chalong",
    "key": "chalong",
    "caption": "Chalong Bay",
    "alt": "Chalong Bay, Phuket"
  },
  {
    "area": "Nai Harn",
    "name": "Nai Harn",
    "key": "nai-harn",
    "caption": "Nai Harn coastline",
    "alt": "Nai Harn coastline, Phuket"
  }
];
export const photoCredits=[
  {
    "key": "thalang",
    "source": "https://commons.wikimedia.org/wiki/File:(2024)_%E0%B8%A7%E0%B8%B1%E0%B8%94%E0%B8%9E%E0%B8%A3%E0%B8%B0%E0%B8%97%E0%B8%AD%E0%B8%87_%E0%B8%AD.%E0%B8%96%E0%B8%A5%E0%B8%B2%E0%B8%87_%E0%B8%88.%E0%B8%A0%E0%B8%B9%E0%B9%80%E0%B8%81%E0%B9%87%E0%B8%95_(36).jpg",
    "author": "กสิณธร ราชโอรส",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  {
    "key": "bang-tao",
    "source": "https://commons.wikimedia.org/wiki/File:Bang_Tao_Beach_(53667853591).jpg",
    "author": "Raita Futo from Tokyo, Japan",
    "license": "CC BY 2.0",
    "licenseUrl": "https://creativecommons.org/licenses/by/2.0"
  },
  {
    "key": "chalong",
    "source": "https://commons.wikimedia.org/wiki/File:Chalong_Bay_-_panoramio.jpg",
    "author": "egor_demin",
    "license": "CC BY 3.0",
    "licenseUrl": "https://creativecommons.org/licenses/by/3.0"
  },
  {
    "key": "kamala",
    "source": "https://commons.wikimedia.org/wiki/File:Kamala_Beach.jpg",
    "author": "Jules Antonio",
    "license": "CC BY-SA 2.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/2.0"
  },
  {
    "key": "kata",
    "source": "https://commons.wikimedia.org/wiki/File:Kata_Beach,_Phuket.jpg",
    "author": "Ken Eckert",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  {
    "key": "patong",
    "source": "https://commons.wikimedia.org/wiki/File:Patong_Beach_in_Phuket.jpg",
    "author": "Ewong17",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  {
    "key": "nai-harn",
    "source": "https://commons.wikimedia.org/wiki/File:Phuket,_Nai_Harn_beach.jpg",
    "author": "Phuket@photographer.net",
    "license": "CC BY 2.0",
    "licenseUrl": "https://creativecommons.org/licenses/by/2.0"
  },
  {
    "key": "rawai",
    "source": "https://commons.wikimedia.org/wiki/File:Phuket_-_Rawai_Beach_16.jpg",
    "author": "Peter R. | ADwarf",
    "license": "CC BY-SA 3.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/3.0"
  },
  {
    "key": "villas",
    "source": "https://www.pexels.com/photo/terrace-of-modern-resort-house-5563466/",
    "author": "Jonathan Borba",
    "license": "Pexels License",
    "licenseUrl": "https://www.pexels.com/license/"
  },
  {
    "key": "apartments",
    "source": "https://www.pexels.com/photo/modern-apartment-interior-with-pool-view-34983172/",
    "author": "GALERI CREATOR",
    "license": "Pexels License",
    "licenseUrl": "https://www.pexels.com/license/"
  },
  {
    "key": "long-stay",
    "source": "https://www.pexels.com/photo/interior-of-cozy-living-room-5570222/",
    "author": "Jonathan Borba",
    "license": "Pexels License",
    "licenseUrl": "https://www.pexels.com/license/"
  },
  {
    "key": "ownership",
    "source": "https://www.pexels.com/photo/modern-luxury-home-with-pool-in-sunny-setting-40807982/",
    "author": "Alef Morais",
    "license": "Pexels License",
    "licenseUrl": "https://www.pexels.com/license/"
  }
];
