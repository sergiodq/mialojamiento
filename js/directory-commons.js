import { directoryHttpsUrl, directoryPhotoId } from './directory-photos.js';

const commonsApi = 'https://commons.wikimedia.org/w/api.php';
const reusable = /^(CC0(?: 1\.0)?|CC BY(?:-SA)? [1-4]\.\d|Public domain)$/i;

function plainText(value) {
  const template = document.createElement('template');
  template.innerHTML = value || '';
  return template.content.textContent.trim();
}

function normalized(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function containsPhrase(text, phrase) {
  return phrase.length > 3 && (' ' + text + ' ').includes(' ' + phrase + ' ');
}

async function wikiRequest(endpoint, params, signal) {
  const query = new URLSearchParams({ ...params, format: 'json', formatversion: '2', origin: '*' });
  const response = await fetch(endpoint + '?' + query, { signal });
  if (!response.ok) return {};
  return response.json();
}

async function commonsFiles(params, signal) {
  const { query } = await wikiRequest(commonsApi, {
    action: 'query', prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: '960',
    iiextmetadatafilter: 'Artist|ImageDescription|LicenseShortName|LicenseUrl',
    ...params
  }, signal);
  return query?.pages || [];
}

function licensedPhoto(page) {
  const image = page.imageinfo?.[0];
  if (!image || !['image/jpeg', 'image/png', 'image/webp'].includes(image.mime)) return undefined;
  const meta = image.extmetadata || {};
  const license = plainText(meta.LicenseShortName?.value);
  const author = plainText(meta.Artist?.value);
  const licenseUrl = directoryHttpsUrl(meta.LicenseUrl?.value);
  const source = directoryHttpsUrl(image.descriptionurl);
  const thumbnail = directoryHttpsUrl(image.thumburl);
  if (!reusable.test(license) || !source || !thumbnail ||
      new URL(source).hostname !== 'commons.wikimedia.org' ||
      !['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(new URL(thumbnail).hostname) ||
      (/^CC BY/i.test(license) && (!author || !licenseUrl))) return undefined;
  return { imagen: thumbnail, fuente: source, credito: author || 'Wikimedia Commons', licencia: license, licenciaUrl: licenseUrl };
}

async function linkedPhotos(candidates, photos, signal) {
  const ids = [...new Set(candidates.map(place => place.wikidata).filter(Boolean))];
  if (!ids.length) return;
  const { entities } = await wikiRequest('https://www.wikidata.org/w/api.php', {
    action: 'wbgetentities', ids: ids.join('|'), props: 'claims'
  }, signal);
  const filesById = new Map(ids.flatMap(id => {
    const statements = entities?.[id]?.claims?.P18 || [];
    const claim = statements.find(item => item.rank === 'preferred') || statements.find(item => item.rank === 'normal');
    const file = claim?.mainsnak?.datavalue?.value;
    return typeof file === 'string' && file ? [[id, 'File:' + file]] : [];
  }));
  if (!filesById.size) return;
  const files = await commonsFiles({ titles: [...new Set(filesById.values())].join('|'), redirects: '1' }, signal);
  const byTitle = new Map(files.map(page => [normalized(page.title), licensedPhoto(page)]));
  for (const place of candidates) {
    const file = filesById.get(place.wikidata);
    const photo = file && byTitle.get(normalized(file));
    if (photo) photos.set(place.id, photo);
  }
}

export async function findCommonsPhotos(places, signal) {
  const candidates = places.flatMap(place => {
    const id = directoryPhotoId(place.osm_type, place.osm_id);
    const address = place.address || {};
    const locality = address.city || address.town || address.village || address.municipality;
    const entity = place.extratags?.wikidata || '';
    if (!id || !place.name) return [];
    return [{ id, name: normalized(place.name), locality: normalized(locality || ''), wikidata: /^Q[1-9]\d+$/.test(entity) ? entity : '' }];
  });
  const photos = new Map();
  await linkedPhotos(candidates, photos, signal).catch(() => {});
  const remaining = candidates.filter(place => !photos.has(place.id) && place.locality);
  if (!remaining.length || signal?.aborted) return photos;

  const queries = [...new Set(remaining.map(place => '("' + place.name + '" "' + place.locality + '")'))];
  const files = await commonsFiles({
    generator: 'search', gsrnamespace: '6', gsrlimit: '30', gsrsearch: queries.join(' OR ')
  }, signal).catch(() => []);
  for (const page of files) {
    const title = normalized(page.title || '');
    const context = title + ' ' + normalized(plainText(page.imageinfo?.[0]?.extmetadata?.ImageDescription?.value));
    const matches = remaining.filter(place => containsPhrase(title, place.name) && containsPhrase(context, place.locality));
    if (matches.length !== 1 || photos.has(matches[0].id)) continue;
    const photo = licensedPhoto(page);
    if (photo) photos.set(matches[0].id, photo);
  }
  return photos;
}
