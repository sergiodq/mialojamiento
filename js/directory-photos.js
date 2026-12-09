export function directoryPhotoId(type, id) {
  return /^(node|way|relation)$/.test(type) && /^[1-9]\d{0,19}$/.test(String(id)) ? type + '-' + id : '';
}

export function directoryHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
