import { directoryPhotoId, directoryHttpsUrl } from './directory-photos.js';
import { findCommonsPhotos } from './directory-commons.js';
import { verifiedLodgingDetails } from './directory-verified-details.js';

const form = document.querySelector('.search');
const destination = document.querySelector('#destination');
const kind = document.querySelector('#lodging-kind');
const provinceChoices = document.querySelector('#province-choices');
const submit = form.querySelector('button[type="submit"]');
const home = document.querySelector('.home');
const mapTitle = document.querySelector('#map-title');
const mapStatus = document.querySelector('#map-status');
const mapContainer = document.querySelector('#lodging-map');
const mapJumpLinks = document.querySelectorAll('.directory-jump');
const searchStatus = document.querySelector('#search-status');
const resultsTitle = document.querySelector('#search-results-title');
const results = document.querySelector('#lodging-results');
const detail = document.querySelector('#lodging-detail');
const detailTitle = document.querySelector('#lodging-name');
const photo = document.querySelector('#lodging-photo');
const photoImage = document.querySelector('#lodging-photo-image');
const photoSource = document.querySelector('#lodging-photo-source');
const photoResearch = document.querySelector('#photo-research');
const photoResearchStatus = document.querySelector('#photo-research-status');
const photoCandidates = document.querySelector('#photo-candidates');
const photoResearchLink = document.querySelector('#photo-research-link');
const photoNote = document.querySelector('#lodging-photo-note');
const photoLicense = document.querySelector('#lodging-photo-license');
const detailType = document.querySelector('#lodging-type');
const detailAddress = document.querySelector('#lodging-address');
const detailDescription = document.querySelector('#lodging-description');
const detailHours = document.querySelector('#lodging-hours');
const verifiedSource = document.querySelector('#lodging-verified-source');
const detailFeatures = document.querySelector('#lodging-features');
const contact = document.querySelector('#lodging-contact');
const phoneLink = document.querySelector('#lodging-phone');
const emailLink = document.querySelector('#lodging-email');
const websiteLink = document.querySelector('#lodging-website');
const googleLink = document.querySelector('#lodging-google');
const directionsLink = document.querySelector('#lodging-directions');
const osmLink = document.querySelector('#lodging-osm');
const typeLabels = { hotel: 'Hotel', hostel: 'Hostel', guest_house: 'Posada', motel: 'Motel', chalet: 'Cabaña', apartment: 'Departamento', camp_site: 'Camping', resort: 'Resort', alpine_hut: 'Refugio' };
const lodgingTypes = new Set(Object.keys(typeLabels));
const cache = new Map();
let map;
let mapReady = false;
let markers = [];
let resultPins = [];
let lastRequest = 0;
const localPreview = location.hostname === '127.0.0.1' || location.hostname === 'localhost';

async function reserveSearchWindow() {
  if (localPreview) return;
  try {
    const {db, doc, setDoc, serverTimestamp} = await import('./firebase-config.js');
    await setDoc(doc(db, 'limite_busqueda_publica', 'nominatim'), {ultimo: serverTimestamp()});
  } catch (error) {
    // Firestore does not distinguish an occupied search slot from other permission denials.
    const code = error?.code === 'permission-denied' ? 'BUSQUEDA_NO_DISPONIBLE' : 'SERVICIO_BUSQUEDA';
    throw new Error(code, { cause: error });
  }
}

function updateMapJumpLinks() {
  for (const link of mapJumpLinks) link.hidden = !mapReady || !results.childElementCount;
}

function announceMapUnavailable() {
  const instance = map;
  map = null;
  markers = [];
  mapReady = false;
  try { instance?.remove(); } catch { /* A partially initialized map may not cleanly tear down. */ }
  mapContainer.hidden = true;
  mapStatus.hidden = false;
  mapStatus.textContent = 'El mapa no está disponible. Podés consultar el listado.';
  updateMapJumpLinks();
}

const mapLibrary = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.1/dist/maplibre-gl';
const mapTimeout = 6000;

function loadMapAsset(node) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => finish(false), mapTimeout);
    function finish(loaded) {
      window.clearTimeout(timer);
      node.onload = node.onerror = null;
      if (loaded) resolve();
      else {
        node.remove();
        reject(new Error('MapLibre no disponible'));
      }
    }
    node.onload = () => finish(true);
    node.onerror = () => finish(false);
    // Keep MapLibre's selectors below the directory's own styles in the cascade.
    document.head.prepend(node);
  });
}

async function initPublicMap() {
  try {
    if (!window.maplibregl) {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = mapLibrary + '.css';
      const script = document.createElement('script');
      script.src = mapLibrary + '.js';
      script.async = true;
      await Promise.all([loadMapAsset(css), loadMapAsset(script)]);
    }

    const { Map: MapView, NavigationControl } = window.maplibregl;
    const instance = new MapView({
      container: 'lodging-map',
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [-71.6467, -40.7617],
      zoom: 12,
      cooperativeGestures: true
    });
    map = instance;
    const timer = window.setTimeout(() => {
      if (map === instance) announceMapUnavailable();
    }, mapTimeout);
    instance.once('load', () => {
      if (map !== instance) return;
      window.clearTimeout(timer);
      mapReady = true;
      mapContainer.hidden = false;
      mapStatus.hidden = true;
      refreshResultPins();
    });
    instance.addControl(new NavigationControl({ showCompass: false }));
  } catch {
    announceMapUnavailable();
  }
}

// Download the optional map only after an opportunity to paint the search controls.
window.requestAnimationFrame(() => window.requestAnimationFrame(initPublicMap));

function formatPlaceAddress(place, name) {
  const address = place.address || {};
  const street = [address.road || address.pedestrian, address.house_number].filter(Boolean).join(' ');
  const locality = address.city || address.town || address.village || address.municipality;
  const parts = [...new Set([street, locality, address.state].filter(Boolean))];
  return parts.join(', ') || place.display_name.replace(name + ', ', '');
}

function getPlaceContact(tags) {
  const phone = (tags['contact:phone'] || tags.phone || '').split(';')[0].trim();
  const number = phone.replace(/[\s().-]/g, '');
  const email = (tags['contact:email'] || tags.email || '').split(';')[0].trim();
  const website = (tags['contact:website'] || tags.website || '').split(';')[0].trim();
  let webUrl = '';
  try {
    const url = new URL(website);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) webUrl = url.href;
  } catch {
    // A listing may contain a missing or incomplete link.
  }
  return {
    phone: /^\+?\d{5,17}$/.test(number) ? phone : '',
    number,
    email: /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(email) ? email : '',
    webUrl
  };
}

function updateContact(info) {
  for (const [link, href] of [
    [phoneLink, info.phone ? 'tel:' + info.number : ''],
    [emailLink, info.email ? 'mailto:' + encodeURIComponent(info.email).replace('%40', '@') : ''],
    [websiteLink, info.webUrl]
  ]) {
    link.hidden = !href;
    if (href) link.href = href;
    else link.removeAttribute('href');
  }
  phoneLink.textContent = info.phone ? 'Llamar · ' + info.phone : '';
  contact.hidden = !(info.phone || info.email || info.webUrl);
}

function getPlaceFeatures(tags) {
  const features = [];
  if (/^[1-5]$/.test(tags.stars)) features.push(tags.stars + ' estrellas');
  if (['wlan', 'yes'].includes(tags.internet_access) || tags.wifi === 'yes') features.push('Wi-Fi');
  if (tags.wheelchair === 'yes') features.push('Acceso en silla de ruedas');
  if (tags.wheelchair === 'limited') features.push('Acceso en silla de ruedas limitado');
  if (tags.air_conditioning === 'yes') features.push('Aire acondicionado');
  if (tags.breakfast === 'yes') features.push('Ofrece desayuno');
  if (tags.dog === 'yes') features.push('Admite perros');
  if (/^[1-9]\d{0,3}$/.test(tags.rooms)) features.push(tags.rooms + (tags.rooms === '1' ? ' habitación' : ' habitaciones'));
  return features;
}

function renderFeatures(list, labels) {
  list.replaceChildren(...labels.map(label => {
    const item = document.createElement('li');
    item.textContent = label;
    return item;
  }));
  list.hidden = !labels.length;
}
let photoRequest;
let commonsRequest;
let commonsPhotos = Promise.resolve(new Map());

function resetPhoto() {
  photoRequest?.abort();
  photo.hidden = true;
  photoImage.removeAttribute('src');
  photoSource.removeAttribute('href');
  photoSource.hidden = false;
  photoNote.hidden = true;
  delete photoImage.dataset.illustration;
  photoResearch.hidden = true;
  photoCandidates.replaceChildren();
  photoCandidates.hidden = true;
  photoLicense.hidden = true;
  photoLicense.removeAttribute('href');
}

async function archivePreviewPhoto(place, name, id, signal) {
  photoResearch.hidden = false;
  const candidates = verifiedLodgingDetails.get(id)?.photoCandidates || [];
  for (const [index, url] of candidates.entries()) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Foto del sitio oficial ' + (index + 1);
    item.append(link);
    photoCandidates.append(item);
  }
  photoCandidates.hidden = !candidates.length;
  photoResearchStatus.textContent = candidates.length
    ? 'Fotos del sitio oficial · permiso pendiente'
    : 'Buscando una foto para el archivo local…';
  photoResearchLink.href = 'https://www.google.com/search?' +
    new URLSearchParams({ tbm: 'isch', q: name + ' ' + formatPlaceAddress(place, name) });

  try {
    const known = await commonsPhotos;
    if (signal.aborted) return;
    const found = known.get(id) ||
      (await findCommonsPhotos([place], AbortSignal.any([signal, AbortSignal.timeout(6500)]))).get(id);
    if (signal.aborted) return;
    if (!found) {
      if (!candidates.length) photoResearchStatus.textContent = 'No encontramos una foto reutilizable. Podés revisar candidatas para pedir permiso.';
      return;
    }
    const response = await fetch('/__preview/archive-photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name, photo: found }),
      signal
    });
    if (!response.ok) throw new Error('Archivo no disponible');
    const result = await response.json();
    if (!signal.aborted) photoResearchStatus.textContent = 'Guardada en ' + result.archivo;
  } catch {
    if (!signal.aborted && !candidates.length) photoResearchStatus.textContent = 'No se pudo guardar la foto en el archivo local.';
  }
}

function showLodgingIllustration(type) {
  if (photoImage.dataset.illustration === 'true') return;
  photoImage.dataset.illustration = 'true';
  photoImage.alt = type === 'chalet' ? 'Ilustración de una cabaña' : 'Ilustración de un alojamiento serrano';
  photoSource.hidden = true;
  photoLicense.hidden = true;
  photoNote.textContent = 'Imagen ilustrativa · no corresponde a este alojamiento';
  photoNote.hidden = false;
  photoImage.src = type === 'chalet' ? 'img/ilustracion-cabana.webp' : 'img/ilustracion-hotel.webp';
}

async function loadPlacePhoto(place, name) {
  resetPhoto();
  const id = directoryPhotoId(place.osm_type, place.osm_id);
  if (!id) return;
  const request = new AbortController();
  photoRequest = request;
  if (location.origin === 'http://127.0.0.1:4175') archivePreviewPhoto(place, name, id, request.signal);
  if (location.hostname === '127.0.0.1' && ['way-719003001', 'way-1223911087'].includes(id)) {
    photoImage.alt = 'Pileta del Hotel Victory';
    photoSource.textContent = 'Foto aportada para la vista previa';
    photoImage.src = '/__preview/hotel-victory.png';
    return;
  }
  const approvedPhoto = import('./firebase-config.js').then(async ({ db, doc, getDoc }) => {
    const snapshot = await getDoc(doc(db, 'fotos_directorio', id));
    return snapshot.data();
  }).catch(() => undefined);
  const fallbackPhoto = commonsPhotos.then(photos => photos.get(id));
  const approved = await approvedPhoto;
  const data = approved || await fallbackPhoto;
  if (request.signal.aborted) return;
  if (!data) {
    showLodgingIllustration(place.type);
    return;
  }

  const image = directoryHttpsUrl(data.imagen);
  const source = directoryHttpsUrl(data.fuente);
  if (!image || !source) {
    showLodgingIllustration(place.type);
    return;
  }
  photoImage.dataset.placeType = place.type;
  photoImage.alt = 'Imagen de ' + name;
  photoSource.href = source;
  photoSource.textContent = data.credito + ' · ' + data.licencia;
  const licenseUrl = directoryHttpsUrl(data.licenciaUrl);
  if (licenseUrl) {
    photoLicense.href = licenseUrl;
    photoLicense.hidden = false;
  }
  photoImage.src = image;
}

photoImage.addEventListener('load', () => { if (detail.open && photoImage.hasAttribute('src')) photo.hidden = false; });
photoImage.addEventListener('error', () => {
  photo.hidden = true;
  if (detail.open && photoImage.hasAttribute('src')) showLodgingIllustration(photoImage.dataset.placeType);
});
detail.addEventListener('close', resetPhoto);
detail.addEventListener('click', event => {
  if (event.target === detail) {
    const bounds = detail.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) detail.close();
  }
});

function refreshResultPins() {
  updateMapJumpLinks();
  if (!mapReady || !map) return;
  try {
    markers.forEach(marker => marker.remove());
    markers = [];
    map.resize();
    if (!resultPins.length) return;
    const { Marker, LngLatBounds } = window.maplibregl;
    const bounds = new LngLatBounds();
    for (const {coordinates, index, name, selectPlace} of resultPins) {
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'lodging-marker';
      marker.textContent = String(index + 1);
      marker.setAttribute('aria-label', 'Ver resultado: ' + name);
      marker.setAttribute('aria-haspopup', 'dialog');
      marker.addEventListener('click', selectPlace);
      markers.push(new Marker({ element: marker }).setLngLat(coordinates).addTo(map));
      bounds.extend(coordinates);
    }
    map.fitBounds(bounds, { padding: 45, maxZoom: 15, duration: 450 });
  } catch {
    announceMapUnavailable();
  }
}

function renderResults(places) {
  resultPins = [];
  results.replaceChildren();
  if (detail.open) detail.close();
  commonsRequest?.abort();
  commonsRequest = new AbortController();
  const signal = AbortSignal.any([commonsRequest.signal, AbortSignal.timeout(6500)]);
  commonsPhotos = findCommonsPhotos(places, signal).catch(() => new Map());

  for (const [index, place] of places.entries()) {
    const coordinates = [Number(place.lon), Number(place.lat)];
    const item = document.createElement('li');
    item.className = 'lodging-card';
    const name = place.name || place.display_name.split(',')[0];
    const verified = verifiedLodgingDetails.get(directoryPhotoId(place.osm_type, place.osm_id));
    const address = verified?.address || formatPlaceAddress(place, name);
    const type = typeLabels[place.type];
    const tags = place.extratags ?? {};
    const listingContact = getPlaceContact(verified ? { ...tags, 'contact:website': verified.website } : tags);
    const features = [...new Set([...(verified?.services || []), ...getPlaceFeatures(tags)])];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lodging-result';
    button.setAttribute('aria-controls', detail.id);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-pressed', 'false');

    const number = document.createElement('span');
    number.className = 'result-number';
    number.textContent = String(index + 1);
    number.setAttribute('aria-hidden', 'true');
    const copy = document.createElement('span');
    copy.className = 'result-copy';
    const category = document.createElement('span');
    category.className = 'lodging-type';
    category.textContent = type;
    const title = document.createElement('strong');
    title.textContent = name;
    const subtitle = document.createElement('span');
    subtitle.className = 'result-caption';
    subtitle.textContent = address;
    const chevron = document.createElement('span');
    chevron.className = 'result-chevron';
    chevron.textContent = '›';
    chevron.setAttribute('aria-hidden', 'true');
    copy.append(category, title, subtitle);
    const summary = document.createElement('span');
    summary.className = 'result-extras';
    const extras = features.slice(0, 2);
    if (listingContact.phone || listingContact.email || listingContact.webUrl) extras.push('Contacto disponible');
    summary.textContent = extras.join(' · ');
    if (extras.length) copy.append(summary);
    button.append(number, copy, chevron);
    item.append(button);
    results.append(item);

    function selectPlace() {
      results.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      detailType.textContent = type;
      detailTitle.textContent = name;
      detailAddress.textContent = address;
      updateContact(listingContact);
      detailHours.textContent = verified?.hours || '';
      detailHours.hidden = !verified?.hours;
      const verifiedUrl = directoryHttpsUrl(verified?.source);
      verifiedSource.replaceChildren();
      verifiedSource.hidden = !verifiedUrl;
      if (verifiedUrl) {
        const link = document.createElement('a');
        link.href = verifiedUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Datos publicados por el alojamiento';
        verifiedSource.append(link);
      }
      const description = (tags['description:es'] || tags.description || '').trim();
      detailDescription.textContent = description;
      detailDescription.hidden = !description;
      renderFeatures(detailFeatures, features);
      const location = coordinates.slice().reverse().join(',');
      const search = new URLSearchParams({ api: '1', query: [name, address, 'Argentina'].filter(Boolean).join(', ') });
      googleLink.href = 'https://www.google.com/maps/search/?' + search;
      const directions = new URLSearchParams({ api: '1', destination: location });
      directionsLink.href = 'https://www.google.com/maps/dir/?' + directions;
      osmLink.href = 'https://www.openstreetmap.org/' + place.osm_type + '/' + place.osm_id;
      detail.showModal();
      loadPlacePhoto(place, name);
    }

    button.addEventListener('click', selectPlace);

    resultPins.push({coordinates, index, name, selectPlace});
  }

  refreshResultPins();
}

const localityCache = new Map();
let geoRefRetryAfter = 0;
let catalog;
let suggestionTimer;
let suggestionRequest = 0;

function normalizeLocality(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es-AR');
}

const provinceAccents = {
  Cordoba: 'Córdoba', 'Entre Rios': 'Entre Ríos', Neuquen: 'Neuquén',
  'Rio Negro': 'Río Negro', Tucuman: 'Tucumán'
};

async function findLocalities(query) {
  const term = normalizeLocality(query);
  if (localityCache.has(term)) return localityCache.get(term);

  const [locality, provincePrefix = ''] = query.split(',').map(part => part.trim());
  const matchesProvince = ([, province]) => normalizeLocality(province).startsWith(normalizeLocality(provincePrefix));
  let places = [];
  if (!provincePrefix && Date.now() >= geoRefRetryAfter) {
    const params = new URLSearchParams({ nombre: locality, max: '6', campos: 'id,nombre,provincia.nombre' });
    try {
      const response = await fetch('https://apis.datos.gob.ar/georef/api/localidades?' + params, {
        signal: AbortSignal.timeout(1500)
      });
      if (!response.ok) throw new Error('Georef no disponible');
      const data = await response.json();
      places = data.localidades.map(place => [place.nombre, place.provincia.nombre]);
    } catch {
      geoRefRetryAfter = Date.now() + 60000;
    }
  }
  if (!places.length) {
    catalog ??= import('./localidades-ar.js').then(module => module.default);
    const knownPlaces = await catalog;
    const prefix = normalizeLocality(locality);
    places = knownPlaces.filter(place => normalizeLocality(place[0]).startsWith(prefix) && matchesProvince(place)).slice(0, 6);
  }
  if (!provincePrefix && places.length) {
    const sameName = normalizeLocality(places[0][0]);
    catalog ??= import('./localidades-ar.js').then(module => module.default);
    const knownPlaces = await catalog.catch(() => []);
    places = [...places, ...knownPlaces.filter(([name]) => normalizeLocality(name) === sameName)];
  }
  places = places.map(([name, province]) => [name, provinceAccents[province] || province]);
  localityCache.set(term, places);
  return places;
}

function cancelLocalityCompletion() {
  clearTimeout(suggestionTimer);
  suggestionRequest += 1;
}

let insertedSuffix = null;

let activeProvince = -1;

function clearProvinceChoices() {
  provinceChoices.replaceChildren();
  provinceChoices.hidden = true;
  destination.setAttribute('aria-expanded', 'false');
  destination.removeAttribute('aria-activedescendant');
  activeProvince = -1;
}

function highlightProvince(index) {
  const options = [...provinceChoices.children];
  activeProvince = index;
  options.forEach((option, position) => option.setAttribute('aria-selected', String(position === index)));
  const option = options[index];
  destination.setAttribute('aria-activedescendant', option.id);
  option.scrollIntoView({ block: 'nearest' });
}

function showProvinceChoices(places, name) {
  const matchingName = normalizeLocality(name);
  const provinces = [...new Set(places.filter(([city]) => normalizeLocality(city) === matchingName)
    .map(([, province]) => province))];
  if (provinces.length < 2) return false;

  for (const [index, province] of provinces.entries()) {
    const option = document.createElement('button');
    option.type = 'button';
    option.id = 'province-choice-' + index;
    option.tabIndex = -1;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', 'false');
    option.textContent = name + ', ' + province;
    option.addEventListener('click', () => {
      destination.value = option.textContent;
      insertedSuffix = null;
      clearProvinceChoices();
      form.requestSubmit();
    });
    provinceChoices.append(option);
  }
  provinceChoices.hidden = false;
  destination.setAttribute('aria-expanded', 'true');
  return true;
}

kind.addEventListener('change', () => {
  cancelLocalityCompletion();
  clearProvinceChoices();
});
destination.addEventListener('blur', cancelLocalityCompletion);
destination.addEventListener('input', event => {
  destination.setCustomValidity('');
  cancelLocalityCompletion();
  insertedSuffix = null;
  clearProvinceChoices();

  const value = destination.value;
  if (!kind.value || value.trim().length < 3 || value !== value.trimStart() ||
      event.isComposing || event.inputType?.startsWith('delete') ||
      destination.selectionStart !== value.length || destination.selectionEnd !== value.length) return;

  const request = suggestionRequest;
  suggestionTimer = setTimeout(async () => {
    try {
      const places = await findLocalities(value.trimEnd());
      if (request !== suggestionRequest || document.activeElement !== destination ||
          destination.value !== value || destination.selectionStart !== value.length ||
          destination.selectionEnd !== value.length) return;

      const prefix = normalizeLocality(value);
      const separator = value.match(/,\s*/)?.[0];
      const joiner = separator === ',' && value.endsWith(',') ? ', ' : separator || ', ';
      const place = places.find(entry => normalizeLocality(entry.join(joiner)).startsWith(prefix));
      if (!place) return;
      const ambiguous = !separator && showProvinceChoices(places, place[0]);
      const match = ambiguous ? place[0] : place.join(joiner);
      if (!match || match.length <= value.length) return;
      destination.value = value + match.slice(value.length);
      destination.setSelectionRange(value.length, destination.value.length);
      insertedSuffix = { prefix: value, completed: destination.value };
    } catch {
      // Manual locality entry remains available if suggestions fail.
    }
  }, 280);
});

destination.addEventListener('keydown', event => {
  if (!provinceChoices.hidden) {
    const count = provinceChoices.childElementCount;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next = activeProvince < 0 ? (direction === 1 ? 0 : count - 1) : (activeProvince + direction + count) % count;
      highlightProvince(next);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (activeProvince >= 0) provinceChoices.children[activeProvince].click();
      else highlightProvince(0);
      return;
    }
    if (event.key === 'Escape') event.preventDefault();
  }
  if (event.key !== 'Escape') return;
  cancelLocalityCompletion();
  clearProvinceChoices();
  if (insertedSuffix && destination.value === insertedSuffix.completed &&
      destination.selectionStart === insertedSuffix.prefix.length &&
      destination.selectionEnd === insertedSuffix.completed.length) {
    event.preventDefault();
    destination.value = insertedSuffix.prefix;
    insertedSuffix = null;
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  cancelLocalityCompletion();
  const query = destination.value.trim();
  if (!provinceChoices.hidden && kind.value && !query.includes(',')) {
    destination.focus();
    highlightProvince(0);
    return;
  }
  if (!query) {
    destination.setCustomValidity('Ingresá una localidad o el nombre de un alojamiento.');
    destination.reportValidity();
    return;
  }

  submit.disabled = true;
  searchStatus.textContent = 'Buscando alojamientos…';
  const params = new URLSearchParams({ format: 'jsonv2', countrycodes: 'ar', limit: '15', addressdetails: '1', extratags: '1' });
  const selectedKind = kind.value;
  if (selectedKind === 'chalet') {
    // Nominatim finds locally named cabins through its free-text search.
    params.set('q', 'cabañas ' + query);
  } else if (selectedKind) {
    params.set('amenity', selectedKind);
    const [city, province] = query.split(',', 2).map(part => part.trim());
    params.set('city', city);
    if (province) params.set('state', province);
  } else {
    params.set('q', query);
  }
  const key = params.toString();
  try {
    if (!cache.has(key)) {
      const delay = Math.max(0, 1100 - (Date.now() - lastRequest));
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      await reserveSearchWindow();
      lastRequest = Date.now();
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${key}`, {
        signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error('OpenStreetMap no respondió');
      const places = await response.json();
      const unique = new Set();
      cache.set(key, places.filter(place =>
        lodgingTypes.has(place.type) && ['node', 'way', 'relation'].includes(place.osm_type) &&
        Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lon))
      ).filter(place => {
        const address = place.display_name.toLocaleLowerCase("es-AR");
        if (unique.has(address)) return false;
        unique.add(address);
        return true;
      }));
    }
    const places = selectedKind ? cache.get(key).filter(place => place.type === selectedKind) : cache.get(key);
    home.classList.toggle('has-results', places.length > 0);
    mapTitle.textContent = places.length ? 'Mapa de resultados' : 'Explorá el mapa';
    renderResults(places);
    searchStatus.textContent = places.length
      ? `${places.length} ${places.length === 1 ? 'alojamiento encontrado' : 'alojamientos encontrados'}`
      : 'No encontramos coincidencias. Revisá la localidad y provincia, probá otra categoría o buscá por nombre.';
    if (places.length) resultsTitle?.focus();
  } catch (error) {
    home.classList.remove('has-results');
    mapTitle.textContent = 'Explorá el mapa';
    renderResults([]);
    const serviceMessages = {
      BUSQUEDA_NO_DISPONIBLE: 'No podemos iniciar otra búsqueda ahora. Probá de nuevo en unos segundos.',
      SERVICIO_BUSQUEDA: 'El servicio de búsqueda no está disponible. Intentá de nuevo en un momento.'
    };
    searchStatus.textContent = serviceMessages[error?.message] ??
      'No pudimos consultar OpenStreetMap. Intentá de nuevo en un momento.';
  } finally {
    submit.disabled = false;
  }
});
