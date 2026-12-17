import { num, round2, uid } from './format.js';

export const UNITS = ['m²', 'ml', 'forfait', 'u', 'h'];
export const STATUSES = ['brouillon', 'envoyé', 'accepté', 'refusé'];

export const newLine = (o = {}) => ({ id: uid(), label: '', qty: 0, unit: 'm²', price: 0, ...o });

export const newQuote = () => ({
  id: uid(), number: null, client: '', address: '', property: 'Appartement / Maison',
  vat: 10, discount: 0, deposit: 0, notes: '', status: 'brouillon',
  lines: [newLine({ label: 'Travaux de peinture' })],
  createdAt: Date.now(), updatedAt: Date.now()
});

export const lineTotal = (l) => round2(num(l.qty) * num(l.price));

export function totals(q) {
  const rawHT = round2(q.lines.reduce((a, l) => a + lineTotal(l), 0));
  const discount = Math.min(round2(num(q.discount)), rawHT);
  const netHT = round2(rawHT - discount);
  const vat = round2((netHT * num(q.vat)) / 100);
  const ttc = round2(netHT + vat);
  const deposit = round2((ttc * Math.min(100, num(q.deposit))) / 100);
  return { rawHT, discount, netHT, vat, ttc, deposit, balance: round2(ttc - deposit) };
}

export const nextNumber = (counter, date = new Date()) =>
  `DEV-${date.getFullYear()}-${String(counter).padStart(4, '0')}`;
