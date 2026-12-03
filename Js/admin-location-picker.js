/* Worldwide location picker for dynamically-rendered Admin branch registration forms. */
(() => {
  'use strict';
  const API = 'https://photon.komoot.io/api/';
  const REVERSE = 'https://photon.komoot.io/reverse';
  let leafletPromise = null;

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const unique = values => values.map(v => String(v || '').trim()).filter((v, i, all) => v && all.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
  const readPlace = p => {
    const street = [p.housenumber, p.street || p.road].filter(Boolean).join(' ').trim() || (p.type === 'street' ? p.name || '' : '');
    const city = p.city || p.city_district || '';
    const town = p.town || '';
    const village = p.village || p.hamlet || p.suburb || p.neighbourhood || p.quarter || p.locality || '';
    const lga = p.county || p.state_district || p.municipality || p.district || p.city_district || '';
    const state = p.state || p.region || p.province || p.state_name || '';
    const country = p.country || '';
    const postalCode = p.postcode || '';
    const address = unique([street, village, town, city, lga, state, postalCode, country]).join(', ');
    const label = unique([p.name, street, village, town, city, state, country]).join(', ') || address;
    return { street, city, town, village, lga, state, country, postalCode, address, label };
  };

  async function loadLeaflet() {
    if (window.L) return true;
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise(resolve => {
      if (!document.getElementById('admin-leaflet-css')) {
        const link = document.createElement('link'); link.id = 'admin-leaflet-css'; link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(link);
      }
      let script = document.getElementById('admin-leaflet-js');
      if (script && window.L) return resolve(true);
      if (!script) { script = document.createElement('script'); script.id = 'admin-leaflet-js'; script.async = true; script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; document.head.appendChild(script); }
      const finish = () => resolve(!!window.L);
      script.addEventListener('load', finish, { once: true }); script.addEventListener('error', finish, { once: true });
      setTimeout(finish, 10000);
    });
    return leafletPromise;
  }

  function init() {
    const input = document.getElementById('adminLocationSearch');
    if (!input || input.dataset.ready === 'true') return;
    const form = input.closest('form'), list = document.getElementById('adminLocationSuggestions');
    const mapNode = document.getElementById('adminLocationMap'), status = document.getElementById('adminLocationStatus');
    const gps = document.getElementById('adminUseGps');
    if (!form || !list || !mapNode || !status || !gps) return;
    input.dataset.ready = 'true';
    const $ = name => form.querySelector(`[name="${name}"]`);
    const setStatus = (message, error = false) => { status.textContent = message; status.className = `location-status${error ? ' error' : ''}`; };
    let map = null, marker = null, features = [], timer = null, controller = null, reverseController = null;

    async function ensureMap() {
      if (!(await loadLeaflet())) { mapNode.innerHTML = '<div class="location-fallback">Map unavailable. Search or enter a location manually.</div>'; return false; }
      if (!map) {
        map = window.L.map(mapNode, { scrollWheelZoom: false }).setView([18, 0], 2);
        window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
        map.on('click', e => reverse(e.latlng.lat, e.latlng.lng, 'Map pin selected'));
      }
      setTimeout(() => map && map.invalidateSize(), 150); return true;
    }
    function dropPin(lat, lng, zoom = 15) {
      if (!map) return;
      const pt = [Number(lat), Number(lng)];
      if (!marker) marker = window.L.marker(pt, { draggable: true }).addTo(map); else marker.setLatLng(pt);
      marker.off('dragend').on('dragend', () => { const p = marker.getLatLng(); reverse(p.lat, p.lng, 'Adjusted map pin'); });
      map.setView(pt, Math.max(map.getZoom(), zoom));
    }
    function write(place, lat, lng, provider = 'Photon / OpenStreetMap', reference = '') {
      const values = {
        country: place.country, state: place.state, lga: place.lga, city: place.city,
        town: place.town, village: place.village, street: place.street,
        address: form.dataset.form === 'add-branch' ? place.street : place.address,
        postalCode: place.postalCode, latitude: Number(lat).toFixed(7), longitude: Number(lng).toFixed(7),
        locationLabel: place.label || place.address || 'Selected map point',
        locationProvider: provider, locationReference: reference
      };
      Object.entries(values).forEach(([name, value]) => { const el = $(name); if (el) el.value = value || ''; });
      setStatus(`${values.locationLabel} · ${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`);
      list.classList.add('hidden'); list.innerHTML = '';
    }
    async function reverse(lat, lng, label = 'Map point selected') {
      if (reverseController) reverseController.abort();
      reverseController = new AbortController(); setStatus('Resolving address details for the selected GPS point…');
      try {
        const response = await fetch(`${REVERSE}?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&lang=en`, { signal: reverseController.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error('Reverse lookup failed');
        const json = await response.json(), feature = json.features?.[0];
        if (!feature) throw new Error('No matching address');
        const p = feature.properties || {};
        write(readPlace(p), lat, lng, 'Photon reverse geocoding', [p.osm_type || '', p.osm_id || ''].filter(Boolean).join(':'));
        input.value = $('locationLabel')?.value || label;
        if (await ensureMap()) dropPin(lat, lng, Math.max(map.getZoom(), 15));
      } catch (error) {
        if (error.name === 'AbortError') return;
        write({ country: $('country')?.value || '', label }, lat, lng, 'GPS / map coordinates only', '');
        setStatus(`${label}: coordinates captured. Complete the address details manually.`, false);
      }
    }
    input.addEventListener('input', () => {
      if (timer) clearTimeout(timer); if (controller) controller.abort();
      ['country','state','lga','city','town','village','address','postalCode','latitude','longitude','locationLabel','locationProvider','locationReference'].forEach(name => { if ($(name)) $(name).value = ''; });
      if (marker && map) { map.removeLayer(marker); marker = null; }
      const query = input.value.trim();
      if (query.length < 3) { list.classList.add('hidden'); setStatus('Type at least 3 characters to search worldwide places.'); return; }
      setStatus('Searching worldwide locations…');
      timer = setTimeout(async () => {
        controller = new AbortController();
        try {
          const response = await fetch(`${API}?q=${encodeURIComponent(query)}&limit=10&lang=en`, { signal: controller.signal, headers: { Accept: 'application/json' } });
          if (!response.ok) throw new Error(`Search failed (${response.status})`);
          const json = await response.json(); features = json.features || [];
          if (input.value.trim() !== query) return;
          list.innerHTML = features.map((feature, index) => { const p = readPlace(feature.properties || {}); return `<button type="button" class="location-option" data-index="${index}"><b>${esc(p.label || p.address || 'Unnamed place')}</b><small>${esc(unique([p.lga, p.state, p.country]).join(', '))}</small></button>`; }).join('') || '<div class="location-fallback">No results. Try a city, town, village, postal code, street or landmark.</div>';
          list.classList.remove('hidden'); setStatus(features.length ? `${features.length} places found. Choose the correct result.` : 'No matching places found.');
        } catch (error) { if (error.name !== 'AbortError') setStatus('Place search is unavailable. Use GPS, the map or manual address entry.', true); }
      }, 500);
    });
    list.addEventListener('click', async event => {
      const button = event.target.closest('[data-index]'); if (!button) return;
      const feature = features[Number(button.dataset.index)]; const coords = feature?.geometry?.coordinates || [];
      const lng = Number(coords[0]), lat = Number(coords[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return setStatus('This result has no usable GPS coordinates. Choose another result.', true);
      const p = feature.properties || {}; write(readPlace(p), lat, lng, 'Photon / OpenStreetMap', [p.osm_type || '', p.osm_id || ''].filter(Boolean).join(':'));
      input.value = $('locationLabel')?.value || '';
      if (await ensureMap()) dropPin(lat, lng, 15);
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') list.classList.add('hidden');
      if (event.key === 'Enter' && !list.classList.contains('hidden')) { const first = list.querySelector('[data-index]'); if (first) { event.preventDefault(); first.click(); } }
    });
    gps.addEventListener('click', () => {
      if (!navigator.geolocation) return setStatus('GPS is not supported in this browser. Search for a location instead.', true);
      gps.disabled = true; setStatus('Requesting permission to use this device GPS…');
      navigator.geolocation.getCurrentPosition(async pos => {
        const lat = pos.coords.latitude, lng = pos.coords.longitude;
        if (await ensureMap()) dropPin(lat, lng, 17); await reverse(lat, lng, 'Current device GPS location'); gps.disabled = false;
      }, error => {
        const msg = error.code === 1 ? 'GPS permission was denied.' : error.code === 2 ? 'Device location is unavailable.' : 'GPS request timed out.';
        setStatus(`${msg} Search for a place or tap the map instead.`, true); gps.disabled = false;
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });
    ensureMap().then(ok => { if (ok) { const lat=Number($('latitude')?.value),lng=Number($('longitude')?.value); if(Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180){dropPin(lat,lng,15);setStatus('Existing branch pin loaded. Move it or select a new worldwide place.');} else setStatus('Search worldwide places, use GPS or tap the map to position the branch pin.'); } });
  }

  window.LDCAdminLocationPicker = { init };
  init();
  const observer = new MutationObserver(() => init());
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
