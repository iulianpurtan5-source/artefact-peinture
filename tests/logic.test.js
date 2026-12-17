import test from 'node:test';
import assert from 'node:assert/strict';
import { totals, newQuote, newLine, nextNumber } from '../src/quote.js';
import { suggestLines } from '../src/ai.js';
import { num, esc } from '../src/format.js';

test('totaux : HT, remise, TVA, acompte', () => {
  const q = newQuote();
  q.lines = [newLine({ qty: 20, price: 25 }), newLine({ qty: 1, unit: 'forfait', price: 100 })];
  q.discount = 50; q.vat = 10; q.deposit = 30;
  const t = totals(q);
  assert.equal(t.rawHT, 600);
  assert.equal(t.netHT, 550);
  assert.equal(t.vat, 55);
  assert.equal(t.ttc, 605);
  assert.equal(t.deposit, 181.5);
  assert.equal(t.balance, 423.5);
});

test('remise plafonnée au HT, valeurs négatives ignorées', () => {
  const q = newQuote();
  q.lines = [newLine({ qty: 2, price: 10 })];
  q.discount = 999; q.vat = 20;
  assert.equal(totals(q).netHT, 0);
  assert.equal(totals(q).ttc, 0);
  q.discount = -5; q.deposit = 500;
  assert.equal(totals(q).discount, 0);
  assert.equal(totals(q).deposit, 0 + totals(q).ttc); // acompte plafonné à 100 %
});

test('devis vide = 0 €', () => {
  const t = totals(newQuote());
  assert.deepEqual([t.netHT, t.vat, t.ttc], [0, 0, 0]);
});

test('numérotation', () => {
  assert.equal(nextNumber(7, new Date('2026-12-17')), 'DEV-2026-0007');
});

test('num accepte la virgule et refuse le négatif', () => {
  assert.equal(num('12,5'), 12.5);
  assert.equal(num('-3'), 0);
  assert.equal(num('abc'), 0);
});

test('esc neutralise le HTML', () => {
  assert.equal(esc('<img src=x onerror="a">'), '&lt;img src=x onerror=&quot;a&quot;&gt;');
});

test('IA : chambre 12 m² en 2 couches', () => {
  const r = suggestLines('Peinture chambre 12 m2 en 2 couches', { wall: 20, ceiling: 15 });
  assert.equal(r.detected.area, 12);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].price, 20);
  assert.ok(r.lines[0].qty > 25 && r.lines[0].qty < 35, 'murs ~ 31 m²');
});

test('IA : salon murs + plafond + prépa + boiseries', () => {
  const r = suggestLines('Salon 25 m² murs et plafond, préparation et boiseries', { wood: 8 });
  assert.equal(r.lines.length, 4);
  assert.equal(r.lines.find((l) => l.unit === 'ml').qty, 20);
});

test('IA : boiseries seules sans surface', () => {
  const r = suggestLines('Préparation et peinture boiseries', {});
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].unit, 'ml');
  assert.equal(r.lines[0].qty, 0);
});
