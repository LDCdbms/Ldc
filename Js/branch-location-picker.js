/* Worldwide location selector for the Church Branches admin page.
 * Photon provides worldwide place search/reverse geocoding; Leaflet displays the map.
 * Search is debounced and throttled to be considerate of the public demo endpoint.
 */
(() => {
  'use strict';
  const form = document.getElementById('addChurchBranchForm');
  const search = document.getElementById('branchLocationSearch');
  const list = document.getElementById('branchLocationSuggestions');
  const mapElement = document.getElementById('branchLocationMap');
  const statusElement = document.getElementById('branchLocationStatus');
  const gpsButton = document.getElementById('branchUseGps');
  if (!form || !search || !list || !mapElement || search.dataset.initialized === 'true') return;
  search.dataset.initialized = 'true';

  const PHOTON_API = search.dataset.searchEndpoint || 'https://photon.komoot.io/api/';
  const PHOTON_REVERSE_API = search.dataset.reverseEndpoint || 'https://photon.komoot.io/reverse';
  const TILE_URL = mapElement.dataset.tileUrl || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const $ = name => form.querySelector(`[name="${name}"]`);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const setStatus = (message, type = 'info') => {
    statusElement.textContent = message;
    statusElement.className = `location-status ${type === 'error' ? 'error' : type === 'success' ? 'success' : ''}`;
  };
  const dedupe = values => values.map(v => String(v || '').trim()).filter((v, i, all) => v && all.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
  const readPlace = properties => {
    const p = properties || {};
    const country = p.country || '';
    const state = p.state || p.region || p.province || p.state_name || '';
    const lga = p.county || p.state_district || p.municipality || p.district || p.city_district || p.locality || '';
    const town = p.city || p.town || p.village || p.hamlet || p.suburb || p.neighbourhood || p.quarter || p.locality || '';
    const street = [p.housenumber, p.street || p.road].filter(Boolean).join(' ').trim() || (p.type === 'street' ? p.name || '' : '');
    const postalCode = p.postcode || '';
    const address = dedupe([p.name, street, town, lga, state, country]).join(', ');
    const label = dedupe([p.name, town, state, country]).join(', ') || address;
    return { country, state, lga, town, street, postalCode, address, label };
  };

  let map = null;
  let marker = null;
  let features = [];
  let debounceTimer = null;
  let controller = null;
  let lastSearchAt = 0;
  let chosen = false;

  function clearResolvedLocation() {
    chosen = false;
    ['country','state','lga','town','street','address','latitude','longitude','locationLabel','locationSource'].forEach(name => {
      const input = $(name);
      if (input) input.value = '';
    });
    if (marker && map) {
      map.removeLayer(marker);
      marker = null;
    }
  }

  async function loadLeaflet() {
    if (window.L) return true;
    if (!document.getElementById('branch-leaflet-css')) {
      const css = document.createElement('link');
      css.id = 'branch-leaflet-css';
      css.rel = 'stylesheet';
      css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(css);
    }
    return new Promise(resolve => {
      let script = document.getElementById('branch-leaflet-js');
      if (script && window.L) return resolve(true);
      if (!script) {
        script = document.createElement('script');
        script.id = 'branch-leaflet-js';
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.async = true;
        document.head.appendChild(script);
      }
      const finish = () => resolve(!!window.L);
      script.addEventListener('load', finish, { once: true });
      script.addEventListener('error', finish, { once: true });
      setTimeout(finish, 10000);
    });
  }

  async function ensureMap() {
    if (!(await loadLeaflet())) {
      mapElement.innerHTML = '<div class="location-fallback">Map could not load. Place search remains available; please try the map again when connected.</div>';
      setStatus('Map library unavailable. Choose a place suggestion or try again.', 'error');
      return false;
    }
    if (!map) {
      map = window.L.map(mapElement, { scrollWheelZoom: false }).setView([18, 0], 2);
      window.L.tileLayer(TILE_URL, {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'
      }).addTo(map);
      map.on('click', event => reverseGeocode(event.latlng.lat, event.latlng.lng, 'Map point selected'));
    }
    setTimeout(() => map && map.invalidateSize(), 180);
    return true;
  }

  function placeMarker(latitude, longitude, zoom = 16) {
    if (!map) return;
    const point = [Number(latitude), Number(longitude)];
    if (!marker) marker = window.L.marker(point, { draggable: true }).addTo(map);
    else marker.setLatLng(point);
    marker.off('dragend');
    marker.on('dragend', () => {
      const pointNow = marker.getLatLng();
      reverseGeocode(pointNow.lat, pointNow.lng, 'Adjusted map pin');
    });
    map.setView(point, Math.max(map.getZoom(), zoom));
  }

  function writeLocation(place, latitude, longitude, source = 'Photon / OpenStreetMap') {
    const values = {
      country: place.country,
      state: place.state,
      lga: place.lga,
      town: place.town,
      street: place.street,
      address: place.address,
      latitude: Number(latitude).toFixed(7),
      longitude: Number(longitude).toFixed(7),
      locationLabel: place.label || place.address || 'Selected map point',
      locationSource: source
    };
    Object.entries(values).forEach(([name, value]) => {
      const input = $(name);
      if (input) input.value = value || '';
    });
    chosen = true;
    setStatus(`${values.locationLabel} · ${Number(latitude).toFixed(6)}, ${Number(longitude).toFixed(6)}`, 'success');
    list.classList.add('hidden');
    list.innerHTML = '';
  }

  async function reverseGeocode(latitude, longitude, fallbackLabel = 'Map location selected') {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setStatus('The map returned invalid coordinates. Select another point.', 'error');
      return;
    }
    chosen = false;
    setStatus('Finding the address for the selected map point…');
    try {
      const url = `${PHOTON_REVERSE_API}?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&lang=en`;
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Reverse lookup returned ${response.status}`);
      const result = await response.json();
      const feature = result.features && result.features[0];
      if (!feature) throw new Error('No address matched this coordinate.');
      const place = readPlace(feature.properties);
      if (!place.country) throw new Error('The map point could not be matched to a country.');
      writeLocation(place, lat, lng, 'Map pin / Photon reverse geocoding');
      if (search) search.value = place.label || place.address || fallbackLabel;
    } catch (error) {
      // Coordinates remain usable for pin verification, but country/address must still be resolved.
      writeLocation({ country:'', state:'', lga:'', town:'', street:'', address:'', label:fallbackLabel }, lat, lng, 'Map pin (address lookup unavailable)');
      setStatus(`Coordinates selected (${lat.toFixed(6)}, ${lng.toFixed(6)}), but the address could not be resolved. Search and select a place to fill the country/address.`, 'error');
      search.value = fallbackLabel;
    }
  }

  function renderSuggestions() {
    list.innerHTML = features.map((feature, index) => {
      const p = feature.properties || {};
      const place = readPlace(p);
      const primary = place.label || place.address || p.name || 'Unnamed place';
      const secondary = dedupe([place.lga, place.state, place.country]).join(', ');
      return `<button type="button" class="location-option" role="option" aria-selected="false" data-place-index="${index}"><b>${esc(primary)}</b><small>${esc(secondary || p.osm_value || p.type || '')}</small></button>`;
    }).join('');
    if (!features.length) {
      list.innerHTML = '<div class="location-fallback">No results found. Try a nearby city, postal code, street or landmark.</div>';
    }
    list.classList.remove('hidden');
  }

  async function searchPlaces(query, signal) {
    const elapsed = Date.now() - lastSearchAt;
    if (elapsed < 1100) await new Promise(resolve => setTimeout(resolve, 1100 - elapsed));
    if (signal.aborted) return;
    lastSearchAt = Date.now();
    const url = `${PHOTON_API}?q=${encodeURIComponent(query)}&limit=8&lang=en`;
    const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Place search returned ${response.status}`);
    const data = await response.json();
    if (signal.aborted) return;
    features = Array.isArray(data.features) ? data.features : [];
    renderSuggestions();
    setStatus(features.length ? `${features.length} worldwide matches. Select the correct branch location.` : 'No matches. Try a wider or nearby place name.', features.length ? 'success' : 'info');
  }

  search.addEventListener('input', () => {
    const query = search.value.trim();
    clearResolvedLocation();
    list.classList.add('hidden');
    list.innerHTML = '';
    if (controller) controller.abort();
    if (debounceTimer) clearTimeout(debounceTimer);
    if (query.length < 3) {
      setStatus('Type at least 3 characters to search worldwide locations.');
      return;
    }
    setStatus('Searching worldwide locations…');
    debounceTimer = setTimeout(() => {
      controller = new AbortController();
      searchPlaces(query, controller.signal).catch(error => {
        if (error.name !== 'AbortError') setStatus('Worldwide place search is temporarily unavailable. You can use the map or try again shortly.', 'error');
      });
    }, 650);
  });

  list.addEventListener('click', async event => {
    const option = event.target.closest('[data-place-index]');
    if (!option) return;
    const feature = features[Number(option.dataset.placeIndex)];
    const coordinates = feature && feature.geometry && feature.geometry.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) return;
    const longitude = Number(coordinates[0]);
    const latitude = Number(coordinates[1]);
    const place = readPlace(feature.properties);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !place.country) {
      setStatus('This search result is missing location details. Please choose another result.', 'error');
      return;
    }
    search.value = place.label || place.address;
    writeLocation(place, latitude, longitude);
    if (await ensureMap()) placeMarker(latitude, longitude, 16);
  });

  search.addEventListener('keydown', event => {
    if (event.key === 'Escape') list.classList.add('hidden');
    if (event.key === 'Enter' && !list.classList.contains('hidden')) {
      const first = list.querySelector('[data-place-index]');
      if (first) { event.preventDefault(); first.click(); }
    }
  });

  gpsButton.addEventListener('click', async () => {
    if (!navigator.geolocation) {
      setStatus('This browser does not support device GPS. Search for the branch location instead.', 'error');
      return;
    }
    gpsButton.disabled = true;
    setStatus('Requesting GPS permission. Your browser may ask you to allow location access…');
    navigator.geolocation.getCurrentPosition(async position => {
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      if (await ensureMap()) placeMarker(latitude, longitude, 17);
      await reverseGeocode(latitude, longitude, 'Current device location');
      gpsButton.disabled = false;
    }, error => {
      const reason = error.code === 1 ? 'Permission was denied.' : error.code === 2 ? 'The device could not determine a location.' : 'The GPS request timed out.';
      setStatus(`${reason} You can search by place name or tap the map instead.`, 'error');
      gpsButton.disabled = false;
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });

  form.addEventListener('submit', event => {
    const latitude = $('latitude')?.value;
    const longitude = $('longitude')?.value;
    if (!chosen || !latitude || !longitude || !$('country')?.value || !$('locationLabel')?.value) {
      event.preventDefault();
      setStatus('Before saving, choose a place from the worldwide dropdown or use GPS/map and make sure the country/address has been resolved.', 'error');
      search.focus();
    }
  }, true);

  ensureMap().then(ok => {
    if (ok) setStatus('Map ready. Search for the branch or tap the map to select its location.');
  });
})();
