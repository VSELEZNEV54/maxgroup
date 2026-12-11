// Shared browser helpers for panel screens: JSON requests with the Django CSRF token and dates in Vladivostok time.
export function csrfToken() {
  return decodeURIComponent(document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] || '');
}

export async function api<T = Record<string, unknown>>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const init: RequestInit = {method, headers: {Accept: 'application/json'}, cache: 'no-store'};
  if (body instanceof Blob) {
    init.body = body;
    init.headers = {...init.headers, 'Content-Type': body.type, 'X-CSRFToken': csrfToken()};
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = {...init.headers, 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken()};
  }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Нет связи с сервером. Повторите попытку.');
  return data as T;
}

export const stamp = (value: string) => new Date(value).toLocaleString('ru-RU', {
  timeZone: 'Asia/Vladivostok', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
});

export function pickImage(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.addEventListener('change', () => resolve(input.files?.[0] || null), {once: true});
    input.addEventListener('cancel', () => resolve(null), {once: true});
    input.click();
  });
}

/** Shrink a photo in the browser and store it. The server accepts JPG, PNG and WebP up to 4 MB. */
export async function uploadPhoto(file: File, max = 1920) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Не удалось открыть фото. Выберите JPG, PNG или WebP.'); });
  const scale = Math.min(1, max / bitmap.width);
  const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
  const encode = (type: string, quality: number) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
  const webp = await encode('image/webp', .85);
  const body = webp?.type === 'image/webp' ? webp : await encode('image/jpeg', .86);
  if (!body) throw new Error('Браузер не смог подготовить фото.');
  const stored = await api<{url: string; hash: string}>('/api/office/pages/upload/', body);
  return {...stored, width, height};
}
