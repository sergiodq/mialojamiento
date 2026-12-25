import { requireAuth, confirmAppAction } from './app-helpers.js';
import { db, doc, getDoc, writeBatch } from './firebase-config.js';
import { directoryPhotoId, directoryHttpsUrl } from './directory-photos.js';

const field = id => document.getElementById(id);
const form = field('editorial-photo-form');
const status = field('photo-editor-status');
const place = field('editor-place');
const image = field('editor-image');
const source = field('editor-source');
const credit = field('editor-credit');
const license = field('editor-license');
const evidence = field('editor-evidence');
const approved = field('editor-approved');
const remove = field('editor-remove');
const photo = field('editor-photo');
const PREVIEW_TIMEOUT_MS = 12_000;
let verifiedImage = '';
let pendingImage = '';
let previewTimer;
let loadedId = '';
let busy = false;

function getId() {
  const url = new URL(place.value);
  if (url.protocol !== 'https:' || !['openstreetmap.org', 'www.openstreetmap.org'].includes(url.hostname)) return '';
  const [, type, id, extra] = url.pathname.split('/');
  return extra ? '' : directoryPhotoId(type, id);
}

function clearPendingPreview() {
  window.clearTimeout(previewTimer);
  pendingImage = '';
}
function resetPreview() {
  clearPendingPreview();
  verifiedImage = '';
  photo.hidden = true;
  photo.removeAttribute('src');
}

function preview() {
  resetPreview();
  const url = directoryHttpsUrl(image.value);
  if (!url) {
    status.textContent = 'Ingresá una dirección HTTPS de imagen.';
    return;
  }
  status.textContent = 'Cargando vista previa…';
  pendingImage = url;
  previewTimer = window.setTimeout(() => {
    resetPreview();
    status.textContent = 'La imagen tardó demasiado. Verificá el enlace y volvé a previsualizarla.';
  }, PREVIEW_TIMEOUT_MS);
  photo.src = url;
}

function references(id) {
  return [doc(db, 'fotos_directorio', id), doc(db, 'fotos_directorio', id, 'editorial', 'permiso')];
}

function updateSearchLinks() {
  const query = field('editor-name').value.trim();
  field('editor-openverse').href = 'https://openverse.org/search/image?' + new URLSearchParams({ q: query });
  field('editor-commons').href = 'https://commons.wikimedia.org/w/index.php?' +
    new URLSearchParams({ search: query, title: 'Special:MediaSearch', type: 'image' });
}

if (await requireAuth({ roles: ['superadmin'] })) {
  form.hidden = false;
  status.textContent = '';
  field('editor-name').addEventListener('input', updateSearchLinks);
  place.addEventListener('input', () => {
    loadedId = '';
    remove.hidden = true;
    approved.checked = false;
  });
  for (const control of [image, source, credit, license, evidence]) {
    const requireFreshApproval = () => { approved.checked = false; };
    control.addEventListener('input', requireFreshApproval);
    control.addEventListener('change', requireFreshApproval);
  }
  image.addEventListener('input', resetPreview);
  photo.addEventListener('load', () => {
    if (!pendingImage || (photo.currentSrc && photo.currentSrc !== pendingImage)) return;
    verifiedImage = pendingImage;
    clearPendingPreview();
    photo.hidden = false;
    status.textContent = 'Foto lista para revisar.';
  });
  photo.addEventListener('error', () => {
    if (!pendingImage) return;
    resetPreview();
    status.textContent = 'No pudimos mostrar la imagen. Verificá que el enlace abra una foto.';
  });
  field('editor-preview').addEventListener('click', preview);

  async function run(action) {
    if (busy) return;
    let id;
    try { id = getId(); } catch { /* La URL todavía está incompleta. */ }
    if (!id) {
      status.textContent = 'Pegá un enlace válido a la ficha de OpenStreetMap.';
      return;
    }
    busy = true;
    const controls = [...form.querySelectorAll('input, button, select, textarea')];
    controls.forEach(control => { control.disabled = true; });
    try {
      await action(id, references(id));
    } catch (error) {
      status.textContent = error.code === 'permission-denied'
        ? 'Firestore rechazó el acceso. La vista requiere las reglas del directorio.'
        : 'No pudimos completar la operación. Probá de nuevo.';
    } finally {
      controls.forEach(control => { control.disabled = false; });
      busy = false;
    }
  }

  field('editor-load').addEventListener('click', () => run(async (id, refs) => {
    const [published, record] = await Promise.all(refs.map(ref => getDoc(ref)));
    const data = published.data() || {};
    image.value = data.imagen || '';
    source.value = data.fuente || '';
    credit.value = data.credito || '';
    license.value = data.licencia || '';
    license.dispatchEvent(new Event('m3:sync'));
    evidence.value = record.data()?.referencia || '';
    approved.checked = false;
    loadedId = id;
    remove.hidden = !published.exists();
    resetPreview();
    status.textContent = published.exists() ? 'Foto aprobada cargada.' : 'La ficha aún no tiene foto aprobada.';
    if (published.exists()) preview();
  }));

  form.addEventListener('submit', event => {
    event.preventDefault();
    run(async (id, [publicRef, privateRef]) => {
      const imageUrl = directoryHttpsUrl(image.value);
      const sourceUrl = directoryHttpsUrl(source.value);
      if (!imageUrl || !sourceUrl || verifiedImage !== imageUrl || !credit.value.trim() || !evidence.value.trim()) {
        status.textContent = 'Completá la fuente y los créditos, y previsualizá la foto antes de aprobar.';
        return;
      }
      if (!approved.checked) {
        status.textContent = 'Confirmá que el alojamiento es correcto y que tenés permiso para publicar esta foto.';
        return;
      }
      const batch = writeBatch(db);
      batch.set(publicRef, { imagen: imageUrl, fuente: sourceUrl, credito: credit.value.trim(), licencia: license.value });
      batch.set(privateRef, { referencia: evidence.value.trim() });
      await batch.commit();
      loadedId = id;
      remove.hidden = false;
      status.textContent = 'Foto aprobada. Ya puede aparecer al abrir la ficha.';
    });
  });

  remove.addEventListener('click', () => run(async (id, [publicRef]) => {
    if (id !== loadedId || !await confirmAppAction({title:'Retirar foto', message:'La foto dejará de aparecer en la ficha pública. ¿Querés retirarla?', confirmLabel:'Retirar foto', danger:true})) return;
    const batch = writeBatch(db);
    batch.delete(publicRef);
    await batch.commit();
    remove.hidden = true;
    approved.checked = false;
    status.textContent = 'Foto retirada del directorio.';
  }));
}
