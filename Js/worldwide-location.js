/* Worldwide worker address picker.
 * Search/autocomplete and reverse geocoding: Photon (OpenStreetMap data).
 * Interactive map: Leaflet + OpenStreetMap tiles.
 * Public demo endpoints are for modest interactive use; configure a hosted/self-hosted
 * provider before high-volume production use.
 */
(function () {
  'use strict';

  const PHOTON_API = 'https://photon.komoot.io/api/';
  const PHOTON_REVERSE = 'https://photon.komoot.io/reverse';
  const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const $ = (selector) => document.querySelector(selector);
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));

  let selection = null;
  let map = null;
  let marker = null;
  let searchTimer = null;
  let searchController = null;
  let reverseController = null;
  let leafletPromise = null;
  let results = [];
  let activeIndex = -1;
  const searchCache = new Map();

  function setStatus(message, kind = '') {
    const node = $('#workerLocationStatus');
    if (!node) return;
    node.textContent = message;
    node.className = `location-status${kind ? ` ${kind}` : ''}`;
  }

  function setHidden(name, value) {
    const node = $(`#signupForm [name="${name}"]`);
    if (node) node.value = value == null ? '' : String(value);
  }

  function composeAddress(data) {
    return [
      data.street,
      data.town,
      data.lga,
      data.state,
      data.postalCode,
      data.country
    ].filter(Boolean).filter((value, index, list) => list.indexOf(value) === index).join(', ');
  }

  function getAddressParts(properties = {}) {
    const streetName = properties.street || properties.road || '';
    const street = [properties.housenumber, streetName].filter(Boolean).join(' ').trim()
      || (properties.name && properties.name !== (properties.city || properties.town || properties.village) ? properties.name : '');
    const town = properties.city || properties.town || properties.village || properties.hamlet
      || properties.locality || properties.suburb || properties.neighbourhood || '';
    const lga = properties.county || properties.state_district || properties.municipality
      || properties.city_district || properties.district || '';
    const state = properties.state || properties.region || properties.province || '';
    const country = properties.country || '';
    const postalCode = properties.postcode || '';
    return { street, town, lga, state, country, postalCode };
  }

  function showSelectionStatus(data, sourceLabel) {
    const parts = [data.town, data.state, data.country].filter(Boolean).join(', ');
    setStatus(`${sourceLabel}${parts ? ` · ${parts}` : ''}${data.lat != null ? ` · ${Number(data.lat).toFixed(6)}, ${Number(data.lng).toFixed(6)}` : ''}`, 'success');
    const summary = $('#workerLocationSummary');
    if (summary) {
      const address = data.formattedAddress || composeAddress(data) || 'Map point selected';
      summary.innerHTML = `<strong>Selected location</strong><span>${escapeHtml(address)}</span>`;
    }
  }

  function storeSelection(data, sourceLabel = 'Location selected') {
    selection = {
      label: data.label || data.formattedAddress || composeAddress(data) || 'Selected map point',
      formattedAddress: data.formattedAddress || composeAddress(data),
      street: data.street || '',
      town: data.town || '',
      lga: data.lga || '',
      state: data.state || '',
      country: data.country || '',
      postalCode: data.postalCode || '',
      lat: data.lat == null ? null : Number(data.lat),
      lng: data.lng == null ? null : Number(data.lng),
      provider: data.provider || 'Photon / OpenStreetMap',
      reference: data.reference || ''
    };
    setHidden('address', selection.formattedAddress);
    setHidden('country', selection.country);
    setHidden('state', selection.state);
    setHidden('localGovernment', selection.lga);
    setHidden('town', selection.town);
    setHidden('street', selection.street);
    setHidden('postalCode', selection.postalCode);
    setHidden('latitude', selection.lat);
    setHidden('longitude', selection.lng);
    setHidden('locationProvider', selection.provider);
    setHidden('locationReference', selection.reference);
    showSelectionStatus(selection, sourceLabel);
    return selection;
  }

  function featureToLocation(feature) {
    const props = feature?.properties || {};
    const coordinates = feature?.geometry?.coordinates || [];
    const [lng, lat] = coordinates;
    const parts = getAddressParts(props);
    const label = [props.name, props.street, props.city || props.town || props.village, props.state, props.country]
      .filter(Boolean).filter((value, index, list) => list.indexOf(value) === index).join(', ');
    const formattedAddress = composeAddress(parts) || label;
    const ref = [props.osm_type || '', props.osm_id || ''].filter(Boolean).join(':');
    return {
      ...parts,
      label: label || formattedAddress,
      formattedAddress,
      lat: Number(lat),
      lng: Number(lng),
      reference: ref,
      provider: 'Photon / OpenStreetMap'
    };
  }

  function hideSuggestions() {
    const list = $('#workerLocationSuggestions');
    if (list) {
      list.classList.add('hidden');
      list.innerHTML = '';
    }
    activeIndex = -1;
  }

  function displaySuggestions(features) {
    const list = $('#workerLocationSuggestions');
    if (!list) return;
    results = features || [];
    activeIndex = -1;
    if (!results.length) {
      list.innerHTML = '<div class="location-empty">No matching places found. Try a nearby town, district, landmark, or street.</div>';
      list.classList.remove('hidden');
      return;
    }
    list.innerHTML = results.map((feature, index) => {
      const loc = featureToLocation(feature);
      const title = loc.label || loc.formattedAddress || 'Unnamed location';
      const subtitle = loc.formattedAddress && loc.formattedAddress !== title ? loc.formattedAddress : `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
      return `<button type="button" class="location-option" role="option" aria-selected="false" data-location-index="${index}"><span class="location-option-icon">⌖</span><span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(subtitle)}</small></span></button>`;
    }).join('');
    list.classList.remove('hidden');
  }

  async function searchPlaces(query) {
    const key = query.trim().toLowerCase();
    if (searchCache.has(key)) return searchCache.get(key);
    if (searchController) searchController.abort();
    searchController = new AbortController();
    const url = `${PHOTON_API}?q=${encodeURIComponent(query)}&limit=7&lang=en`;
    const response = await fetch(url, { signal: searchController.signal, headers: { 'Accept': 'application/json' } });
    if (!response.ok) throw new Error(`Place search failed (${response.status})`);
    const json = await response.json();
    const features = Array.isArray(json.features) ? json.features : [];
    searchCache.set(key, features);
    if (searchCache.size > 60) searchCache.delete(searchCache.keys().next().value);
    return features;
  }

  function onSearchInput(event) {
    const query = event.target.value.trim();
    selection = null;
    if (marker && map) { map.removeLayer(marker); marker = null; }
    ['address', 'country', 'state', 'localGovernment', 'town', 'street', 'postalCode', 'latitude', 'longitude', 'locationProvider', 'locationReference'].forEach((name) => setHidden(name, ''));
    const summary = $('#workerLocationSummary');
    if (summary) summary.innerHTML = '<strong>No location selected</strong><span>Choose a suggestion or drop a pin on the map.</span>';
    if (searchTimer) clearTimeout(searchTimer);
    if (searchController) searchController.abort();
    hideSuggestions();
    if (query.length < 3) {
      setStatus('Type at least 3 characters to search worldwide, or choose a point on the map.');
      return;
    }
    setStatus('Searching worldwide locations…');
    searchTimer = setTimeout(async () => {
      try {
        const features = await searchPlaces(query);
        if ($('#workerLocationSearch')?.value.trim() !== query) return;
        displaySuggestions(features);
        setStatus(features.length ? `${features.length} matching locations. Select the correct one.` : 'No matching locations. Try a different spelling or nearby landmark.');
      } catch (error) {
        if (error.name === 'AbortError') return;
        hideSuggestions();
        setStatus('Location search is temporarily unavailable. You can still select a point on the map.', 'error');
      }
    }, 600);
  }

  async function loadMapLibrary() {
    if (window.L) return true;
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve) => {
      let completed = false;
      const finish = (ok) => { if (!completed) { completed = true; resolve(ok); } };
      if (!document.getElementById('leaflet-css')) {
        const css = document.createElement('link');
        css.id = 'leaflet-css'; css.rel = 'stylesheet';
        css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(css);
      }
      const existing = document.getElementById('leaflet-js');
      if (existing) {
        if (window.L) return finish(true);
        existing.addEventListener('load', () => finish(!!window.L), { once: true });
        existing.addEventListener('error', () => finish(false), { once: true });
      } else {
        const script = document.createElement('script');
        script.id = 'leaflet-js'; script.async = true;
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.onload = () => finish(!!window.L);
        script.onerror = () => finish(false);
        document.head.appendChild(script);
      }
      setTimeout(() => finish(!!window.L), 9000);
    }).then((ok) => { leafletPromise = null; return ok; });
    return leafletPromise;
  }

  function setMarker(lat, lng, zoom = 15) {
    if (!map || !window.L) return;
    const point = [Number(lat), Number(lng)];
    if (!marker) {
      marker = window.L.marker(point, { draggable: true }).addTo(map);
      marker.on('dragend', () => {
        const pointNow = marker.getLatLng();
        reverseCoordinates(pointNow.lat, pointNow.lng, 'Pin moved');
      });
    } else marker.setLatLng(point);
    map.setView(point, Math.max(map.getZoom(), zoom));
  }

  async function ensureMap() {
    const node = $('#workerLocationMap');
    if (!node) return false;
    if (!window.L) {
      const loaded = await loadMapLibrary();
      if (!loaded || !window.L) {
        node.innerHTML = '<div class="location-map-fallback">The interactive map could not load. Try again when you have an internet connection. You can still search and select a worldwide location above.</div>';
        return false;
      }
    }
    if (!map) {
      node.innerHTML = '';
      map = window.L.map(node, { scrollWheelZoom: false }).setView([18, 0], 2);
      window.L.tileLayer(TILE_URL, {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'
      }).addTo(map);
      map.on('click', (event) => reverseCoordinates(event.latlng.lat, event.latlng.lng, 'Map point selected'));
    }
    setTimeout(() => map && map.invalidateSize(), 180);
    return true;
  }

  async function selectFeature(feature) {
    const data = featureToLocation(feature);
    if (!Number.isFinite(data.lat) || !Number.isFinite(data.lng)) {
      setStatus('This place did not provide usable map coordinates. Select another result.', 'error');
      return;
    }
    const search = $('#workerLocationSearch');
    if (search) search.value = data.formattedAddress || data.label;
    storeSelection(data, 'Location selected');
    hideSuggestions();
    const ready = await ensureMap();
    if (ready) setMarker(data.lat, data.lng, 15);
  }

  async function reverseCoordinates(lat, lng, sourceLabel = 'Map point selected') {
    if (reverseController) reverseController.abort();
    reverseController = new AbortController();
    const coordinatesOnly = { lat, lng, provider: 'Photon / OpenStreetMap' };
    storeSelection(coordinatesOnly, `${sourceLabel} — finding address`);
    setMarker(lat, lng, Math.max(map?.getZoom?.() || 2, 15));
    setStatus(`${sourceLabel}. Looking up country, state, town and street…`);
    try {
      const url = `${PHOTON_REVERSE}?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&lang=en`;
      const response = await fetch(url, { signal: reverseController.signal, headers: { 'Accept': 'application/json' } });
      if (!response.ok) throw new Error(`Reverse lookup failed (${response.status})`);
      const json = await response.json();
      const feature = json.features?.[0];
      if (feature) {
        const data = featureToLocation(feature);
        data.lat = Number(lat); data.lng = Number(lng);
        storeSelection(data, sourceLabel);
        const search = $('#workerLocationSearch');
        if (search) search.value = data.formattedAddress || data.label || `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`;
      } else {
        storeSelection(coordinatesOnly, `${sourceLabel} — coordinates saved; address not found`);
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      storeSelection(coordinatesOnly, `${sourceLabel} — coordinates saved; address lookup unavailable`);
    }
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setStatus('This browser does not support GPS location. Search for your place instead.', 'error');
      return;
    }
    setStatus('Requesting permission to use your device location…');
    navigator.geolocation.getCurrentPosition(async (position) => {
      const { latitude, longitude } = position.coords;
      const ready = await ensureMap();
      if (ready) setMarker(latitude, longitude, 16);
      await reverseCoordinates(latitude, longitude, 'Current GPS location');
    }, (error) => {
      const reasons = {
        1: 'Location permission was denied. You can still search or select a map point.',
        2: 'Your device could not determine its location. Try again or search manually.',
        3: 'The GPS request timed out. Try again or search manually.'
      };
      setStatus(reasons[error.code] || 'Unable to get your location. Search for a place instead.', 'error');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }

  function onSuggestionClick(event) {
    const button = event.target.closest('[data-location-index]');
    if (!button) return;
    const feature = results[Number(button.dataset.locationIndex)];
    if (feature) selectFeature(feature);
  }

  function onSearchKeydown(event) {
    const list = $('#workerLocationSuggestions');
    if (!list || list.classList.contains('hidden')) return;
    if (event.key === 'ArrowDown' && results.length) {
      event.preventDefault(); activeIndex = (activeIndex + 1) % results.length; highlightActiveOption();
    } else if (event.key === 'ArrowUp' && results.length) {
      event.preventDefault(); activeIndex = (activeIndex - 1 + results.length) % results.length; highlightActiveOption();
    } else if (event.key === 'Enter' && activeIndex >= 0 && results[activeIndex]) {
      event.preventDefault(); selectFeature(results[activeIndex]);
    } else if (event.key === 'Escape') hideSuggestions();
  }

  function highlightActiveOption() {
    const options = Array.from($('#workerLocationSuggestions')?.querySelectorAll('.location-option') || []);
    options.forEach((option, index) => {
      option.classList.toggle('active', index === activeIndex);
      option.setAttribute('aria-selected', index === activeIndex ? 'true' : 'false');
    });
    options[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }

  function reset() {
    selection = null; results = []; activeIndex = -1;
    if (searchTimer) clearTimeout(searchTimer);
    if (searchController) searchController.abort();
    if (reverseController) reverseController.abort();
    if ($('#workerLocationSearch')) $('#workerLocationSearch').value = '';
    hideSuggestions();
    ['address', 'country', 'state', 'localGovernment', 'town', 'street', 'postalCode', 'latitude', 'longitude', 'locationProvider', 'locationReference'].forEach((name) => setHidden(name, ''));
    const summary = $('#workerLocationSummary');
    if (summary) summary.innerHTML = '<strong>No location selected</strong><span>Choose a suggestion or drop a pin on the map.</span>';
    setStatus('Type at least 3 characters to search worldwide, or choose a point on the map.');
    if (marker && map) { map.removeLayer(marker); marker = null; }
    if (map) { map.setView([18, 0], 2); setTimeout(() => map?.invalidateSize(), 100); }
  }

  function init() {
    const input = $('#workerLocationSearch');
    const suggestions = $('#workerLocationSuggestions');
    if (!input || input.dataset.locationReady) return;
    input.dataset.locationReady = '1';
    input.addEventListener('input', onSearchInput);
    input.addEventListener('keydown', onSearchKeydown);
    suggestions?.addEventListener('click', onSuggestionClick);
    $('#useMyLocationBtn')?.addEventListener('click', useCurrentLocation);
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.location-autocomplete')) hideSuggestions();
    });
    $('#signupForm')?.addEventListener('reset', () => setTimeout(reset, 0));
  }

  window.WorkerLocationPicker = {
    open: async () => { init(); const ready = await ensureMap(); if (ready) setTimeout(() => map?.invalidateSize(), 150); },
    getSelection: () => selection ? { ...selection } : null,
    reset
  };
  init();
})();
