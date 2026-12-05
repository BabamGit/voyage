// Identifiant aléatoire de cet appareil (rappels push, et pour ne pas s'alerter de ses propres modifications)
const KEY = 'voyage.device.v1';
export function deviceId() {
  let id = localStorage.getItem(KEY);
  if (!id || !/^[A-Za-z0-9_-]{22,64}$/.test(id)) {
    const b = crypto.getRandomValues(new Uint8Array(18));
    id = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem(KEY, id);
  }
  return id;
}
