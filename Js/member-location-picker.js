/* Worldwide member address picker: Photon / OpenStreetMap + Leaflet + browser GPS. */
(() => {
  'use strict';
  const API = 'https://photon.komoot.io/api/';
  const REVERSE = 'https://photon.komoot.io/reverse';
  const TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let leafletPromise;

  function init(form) {
    if (!form || form.dataset.memberLocationReady === 'true') return;
    const search = form.querySelector('#memberLocationSearch');
    const list = form.querySelector('#memberLocationSuggestions');
    const mapNode = form.querySelector('#memberLocationMap');
    const status = form.querySelector('#memberLocationStatus');
    const gpsButton = form.querySelector('#memberUseGps');
    if (!search || !list || !mapNode || !status || !gpsButton) return;
    form.dataset.memberLocationReady = 'true';

    const field = name => form.querySelector(`[name="${name}"]`);
    const setStatus = (message, kind = '') => {
      status.textContent = message;
      status.className = `wp-location-status${kind ? ` ${kind}` : ''}`;
    };
    const unique = items => items.map(v => String(v || '').trim()).filter((v, i, a) => v && a.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
    const placeParts = p => {
      const street = [p.housenumber, p.street || p.road].filter(Boolean).join(' ').trim() || (p.type === 'street' ? p.name || '' : '');
      const city = p.city || p.city_district || '';
      const town = p.town || '';
      const village = p.village || p.hamlet || p.suburb || p.neighbourhood || p.quarter || p.locality || '';
      const localGovernment = p.county || p.state_district || p.municipality || p.district || p.city_district || '';
      const state = p.state || p.region || p.province || p.state_name || '';
      const country = p.country || '';
      const postalCode = p.postcode || '';
      const address = unique([street, village, town, city, localGovernment, state, postalCode, country]).join(', ');
      const label = unique([p.name, street, village, town, city, state, country]).join(', ') || address;
      return { street, city, town, village, localGovernment, state, country, postalCode, address, label };
    };

    let map = null, marker = null, features = [], timer = null, controller = null, reverseController = null;

    async function loadLeaflet() {
      if (window.L) return true;
      if (leafletPromise) return leafletPromise;
      leafletPromise = new Promise(resolve => {
        if (!document.getElementById('ldc-member-leaflet-css')) {
          const css = document.createElement('link'); css.id = 'ldc-member-leaflet-css'; css.rel = 'stylesheet';
          css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
        }
        let script = document.getElementById('ldc-member-leaflet-js');
        if (script && window.L) return resolve(true);
        if (!script) {
          script = document.createElement('script'); script.id = 'ldc-member-leaflet-js'; script.async = true;
          script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; document.head.appendChild(script);
        }
        const finish = () => resolve(!!window.L);
        script.addEventListener('load', finish, { once: true });
        script.addEventListener('error', finish, { once: true });
        setTimeout(finish, 10000);
      });
      return leafletPromise;
    }

    async function ensureMap() {
      if (!(await loadLeaflet())) {
        mapNode.innerHTML = '<div class="wp-location-map-fallback">Map unavailable. You can still search for a place or enter the address manually.</div>';
        return false;
      }
      if (!map) {
        map = window.L.map(mapNode, { scrollWheelZoom: false }).setView([18, 0], 2);
        window.L.tileLayer(TILE, { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
        map.on('click', event => reverse(event.latlng.lat, event.latlng.lng, 'Map pin selected'));
      }
      setTimeout(() => map && map.invalidateSize(), 150);
      return true;
    }

    function placeMarker(lat, lng, zoom = 15) {
      if (!map) return;
      const point = [Number(lat), Number(lng)];
      if (!marker) marker = window.L.marker(point, { draggable: true }).addTo(map);
      else marker.setLatLng(point);
      marker.off('dragend').on('dragend', () => {
        const p = marker.getLatLng(); reverse(p.lat, p.lng, 'Adjusted map pin');
      });
      map.setView(point, Math.max(map.getZoom(), zoom));
    }

    function writePlace(place, lat, lng, provider = 'Photon / OpenStreetMap', reference = '') {
      const values = {
        country: place.country, state: place.state, localGovernment: place.localGovernment,
        city: place.city, town: place.town, village: place.village, street: place.street,
        postalCode: place.postalCode, homeAddress: place.address || place.label,
        latitude: Number(lat).toFixed(7), longitude: Number(lng).toFixed(7),
        locationLabel: place.label || place.address || 'Selected map point',
        locationProvider: provider, locationReference: reference
      };
      Object.entries(values).forEach(([name, value]) => { const el = field(name); if (el) el.value = value || ''; });
      const latText = Number(lat).toFixed(6), lngText = Number(lng).toFixed(6);
      setStatus(`${values.locationLabel} · ${latText}, ${lngText}`, 'success');
      list.classList.add('hidden'); list.innerHTML = '';
    }

    async function reverse(lat, lng, label = 'Map point selected') {
      if (reverseController) reverseController.abort();
      reverseController = new AbortController();
      setStatus('Resolving country, region, city, town, village and street…');
      try {
        const url = `${REVERSE}?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&lang=en`;
        const response = await fetch(url, { signal: reverseController.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(`Address lookup failed (${response.status})`);
        const json = await response.json();
        const feature = json.features?.[0];
        if (!feature) throw new Error('No address was returned for this point.');
        writePlace(placeParts(feature.properties || {}), lat, lng, 'Photon reverse geocoding', [feature.properties?.osm_type || '', feature.properties?.osm_id || ''].filter(Boolean).join(':'));
        if (!field('homeAddress')?.value) setStatus(`${label}: coordinates captured; enter the missing street or place details manually.`, 'success');
        search.value = field('locationLabel')?.value || label;
        if (await ensureMap()) placeMarker(lat, lng, Math.max(map.getZoom(), 15));
      } catch (error) {
        if (error.name === 'AbortError') return;
        const p = { country: '', state: '', localGovernment: '', city: '', town: '', village: '', street: '', postalCode: '', address: '', label };
        writePlace(p, lat, lng, 'GPS / map coordinates only', '');
        setStatus(`${label}: GPS coordinates captured. Address lookup is unavailable; enter the address fields manually.`, 'success');
      }
    }

    search.addEventListener('input', () => {
      if (timer) clearTimeout(timer);
      if (controller) controller.abort();
      ['country','state','localGovernment','city','town','village','street','postalCode','homeAddress','latitude','longitude','locationLabel','locationProvider','locationReference'].forEach(name => { if (field(name)) field(name).value = ''; });
      if (marker && map) { map.removeLayer(marker); marker = null; }
      const query = search.value.trim();
      if (query.length < 3) { list.classList.add('hidden'); setStatus('Enter at least 3 characters to search places worldwide.'); return; }
      setStatus('Searching worldwide places…');
      timer = setTimeout(async () => {
        controller = new AbortController();
        try {
          const response = await fetch(`${API}?q=${encodeURIComponent(query)}&limit=10&lang=en`, { signal: controller.signal, headers: { Accept: 'application/json' } });
          if (!response.ok) throw new Error(`Place search failed (${response.status})`);
          const json = await response.json(); features = json.features || [];
          if (search.value.trim() !== query) return;
          list.innerHTML = features.map((feature, index) => {
            const p = placeParts(feature.properties || {});
            return `<button type="button" class="wp-location-option" data-location-index="${index}"><b>${esc(p.label || p.address || 'Unnamed place')}</b><small>${esc(unique([p.localGovernment, p.state, p.country]).join(', '))}</small></button>`;
          }).join('') || '<div class="wp-location-empty">No matching locations. Try a different spelling, nearby landmark or postal code.</div>';
          list.classList.remove('hidden');
          setStatus(features.length ? `${features.length} matching locations. Select the correct result.` : 'No matching location found.');
        } catch (error) {
          if (error.name !== 'AbortError') { list.classList.add('hidden'); setStatus('Worldwide search is temporarily unavailable. You can use GPS, the map or manual address entry.', 'error'); }
        }
      }, 500);
    });

    list.addEventListener('click', async event => {
      const button = event.target.closest('[data-location-index]'); if (!button) return;
      const feature = features[Number(button.dataset.locationIndex)];
      const coord = feature?.geometry?.coordinates || [];
      const lng = Number(coord[0]), lat = Number(coord[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return setStatus('This result did not provide usable GPS coordinates. Choose another result.', 'error');
      const properties = feature.properties || {}, place = placeParts(properties);
      writePlace(place, lat, lng, 'Photon / OpenStreetMap', [properties.osm_type || '', properties.osm_id || ''].filter(Boolean).join(':'));
      search.value = place.label || place.address;
      if (await ensureMap()) placeMarker(lat, lng, 15);
    });

    search.addEventListener('keydown', event => {
      if (event.key === 'Escape') list.classList.add('hidden');
      if (event.key === 'Enter' && !list.classList.contains('hidden')) {
        const first = list.querySelector('[data-location-index]'); if (first) { event.preventDefault(); first.click(); }
      }
    });

    gpsButton.addEventListener('click', async () => {
      if (!navigator.geolocation) return setStatus('This browser does not support GPS. Search or enter the address manually.', 'error');
      gpsButton.disabled = true; setStatus('Requesting GPS permission. Allow location access in your browser…');
      navigator.geolocation.getCurrentPosition(async position => {
        const lat = position.coords.latitude, lng = position.coords.longitude;
        if (await ensureMap()) placeMarker(lat, lng, 17);
        await reverse(lat, lng, 'Current device GPS location');
        gpsButton.disabled = false;
      }, error => {
        const message = error.code === 1 ? 'GPS permission was denied.' : error.code === 2 ? 'The device could not determine your location.' : 'GPS request timed out.';
        setStatus(`${message} You can search or select a map point instead.`, 'error'); gpsButton.disabled = false;
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    });

    ensureMap().then(ok => { if (ok) setStatus('Search worldwide places, use GPS, or tap the map to choose an address.'); });
  }

  window.LDCMemberLocationPicker = { init };
})();
