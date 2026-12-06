// The desktop receives the browser's serialized href. Keep the original input
// for storage, since escaping a valid Unicode path can expand it past 2,000 units.
export function handoffDocumentHref(value) {
  if (typeof value !== 'string' || value.length > 2000 || !/^https:\/\//i.test(value) ||
      /[\\\u0000-\u001f\u007f]/.test(value)) return '';
  try {
    const url = new URL(value);
    return !url.username && !url.password && url.href.length <= 8192 ? url.href : '';
  } catch { return ''; }
}
