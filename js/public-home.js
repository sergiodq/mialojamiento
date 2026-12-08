const form = document.querySelector('.search');
const destination = document.querySelector('#destination');
const kind = document.querySelector('#lodging-kind');
const provinceChoices = document.querySelector('#province-choices');
const submit = form.querySelector('button');
const home = document.querySelector('.home');
const mapTitle = document.querySelector('#map-title');
const mapStatus = document.querySelector('#map-status');
const searchStatus = document.querySelector('#search-status');
const results = document.querySelector('#lodging-results');
const detail = document.querySelector('#lodging-detail');
const detailTitle = document.querySelector('#lodging-name');
const photo = document.querySelector('#lodging-photo');
const photoImage = document.querySelector('#lodging-photo-image');
const photoSource = document.querySelector('#lodging-photo-source');
const detailType = document.querySelector('#lodging-type');
const detailAddress = document.querySelector('#lodging-address');
const detailDescription = document.querySelector('#lodging-description');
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
let markers = [];
let lastRequest = 0;

try {
  const { Map: MapView, NavigationControl } = window.maplibregl;
  map = new MapView({
    container: 'lodging-map',
    style: 'https://tiles.openfreemap.org/styles/liberty',
    center: [-71.6467, -40.7617],
    zoom: 12,
    cooperativeGestures: true
  });
  map.addControl(new NavigationControl({ showCompass: false }));
  map.once('load', () => { mapStatus.hidden = true; });
  map.on('error', () => {
    if (!map.isStyleLoaded()) mapStatus.textContent = 'El mapa no está disponible. Podés consultar el listado.';
  });
} catch {
  mapStatus.textContent = 'El mapa no está disponible. Podés consultar el listado.';
}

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

function resetPhoto() {
  photoRequest?.abort();
  photo.hidden = true;
  photoImage.removeAttribute('src');
  photoSource.removeAttribute('href');
}

function photoUrl(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Imagen no disponible');
  return url.href;
}

async function loadPlacePhoto(tags = {}, name) {
  resetPhoto();
  const request = new AbortController();
  photoRequest = request;
  try {
    let image;
    let source;
    if (tags.image) {
      image = photoUrl(tags.image.trim());
      source = image;
    } else if (!websiteLink.hidden && websiteLink.href.startsWith('https://')) {
      const page = await fetch(websiteLink.href, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(4500)])
      });
      if (!page.ok || !page.headers.get('content-type')?.includes('text/html')) return;
      const preview = document.createElement('template');
      preview.innerHTML = await page.text();
      const metadata = preview.content.querySelector('meta[property="og:image:secure_url"], meta[property="og:image"], meta[name="twitter:image"]');
      const value = metadata?.getAttribute('content')?.trim();
      if (!value) return;
      image = photoUrl(value, page.url);
      source = page.url;
    }
    if (!image || request.signal.aborted) return;
    photoImage.alt = 'Imagen de ' + name;
    photoSource.href = source;
    photoImage.src = image;
  } catch {
    // The detail remains usable when the host does not share its image.
  }
}

photoImage.addEventListener('load', () => { if (detail.open && photoImage.hasAttribute('src')) photo.hidden = false; });
photoImage.addEventListener('error', () => { photo.hidden = true; });
detail.addEventListener('close', resetPhoto);
detail.addEventListener('click', event => {
  if (event.target === detail) {
    const bounds = detail.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) detail.close();
  }
});

function renderResults(places) {
  markers.forEach(marker => marker.remove());
  markers = [];
  results.replaceChildren();
  if (detail.open) detail.close();

  for (const [index, place] of places.entries()) {
    const coordinates = [Number(place.lon), Number(place.lat)];
    const item = document.createElement('li');
    item.className = 'lodging-card';
    const name = place.name || place.display_name.split(',')[0];
    const address = formatPlaceAddress(place, name);
    const type = typeLabels[place.type];
    const tags = place.extratags ?? {};
    const listingContact = getPlaceContact(tags);
    const features = getPlaceFeatures(tags);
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
      loadPlacePhoto(tags, name);
    }

    button.addEventListener('click', selectPlace);

    if (map) {
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'lodging-marker';
      marker.textContent = String(index + 1);
      marker.setAttribute('aria-label', 'Ver resultado: ' + name);
      marker.setAttribute('aria-haspopup', 'dialog');
      marker.addEventListener('click', selectPlace);
      markers.push(new window.maplibregl.Marker({ element: marker }).setLngLat(coordinates).addTo(map));
    }
  }

  map?.resize();
  if (map && places.length) {
    const bounds = new window.maplibregl.LngLatBounds();
    places.forEach(place => bounds.extend([Number(place.lon), Number(place.lat)]));
    map.fitBounds(bounds, { padding: 45, maxZoom: 15, duration: 450 });
  }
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
    if (places.length) mapTitle.focus();
    searchStatus.textContent = places.length
      ? `${places.length} ${places.length === 1 ? 'alojamiento encontrado' : 'alojamientos encontrados'}`
      : 'No encontramos coincidencias para esa búsqueda. Probá otra categoría o buscá por nombre.';
  } catch {
    home.classList.remove('has-results');
    mapTitle.textContent = 'Explorá el mapa';
    renderResults([]);
    searchStatus.textContent = 'No pudimos consultar OpenStreetMap. Intentá de nuevo en un momento.';
  } finally {
    submit.disabled = false;
  }
});
