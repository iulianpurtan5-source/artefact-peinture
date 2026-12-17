const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const euro = (n) =>
  (Number.isFinite(n) ? n : 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

/** Nombre >= 0 ; accepte la virgule décimale. */
export const num = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const fmt = (n, d = 1) =>
  (Number.isFinite(n) ? n : 0).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
