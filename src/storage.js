const KEY = 'artefact.v2';
let memory = null; // repli si localStorage est indisponible (navigation privée, etc.)

export function loadRoot() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return memory;
}

export function saveRoot(root) {
  memory = root;
  try { localStorage.setItem(KEY, JSON.stringify(root)); return true; } catch { return false; }
}

export function clearRoot() {
  memory = null;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** Hash de mot de passe (PBKDF2 si disponible, sinon simple empreinte : verrou local uniquement). */
export async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  if (globalThis.crypto?.subtle) {
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256);
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  for (const c of salt + password) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return 'fnv' + (h >>> 0).toString(16);
}
