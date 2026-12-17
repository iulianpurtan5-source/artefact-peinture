import { num, round2 } from './format.js';

const strip = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const ROOMS = [
  ['chambre', 'Chambre'], ['salon', 'Salon'], ['sejour', 'Séjour'], ['cuisine', 'Cuisine'],
  ['bureau', 'Bureau'], ['couloir', 'Couloir'], ['entree', 'Entrée'],
  ['salle de bain', 'Salle de bain'], ['sdb', 'Salle de bain'], ['wc', 'WC'],
  ['escalier', "Cage d'escalier"], ['facade', 'Façade'], ['garage', 'Garage']
];

/**
 * Assistant local à règles : extrait pièce, surface, couches et postes depuis une description libre
 * et propose des lignes de devis. Hypothèses (hauteur 2,50 m, 10 % d'ouvertures) rappelées dans `note`.
 */
export function suggestLines(prompt, rates = {}) {
  const raw = String(prompt || '').trim();
  const t = strip(raw);
  const area = (() => {
    const m = t.match(/(\d+(?:[.,]\d+)?)\s*(?:m2|m²|m\s*2|metres?\s*carres?|m\b)/);
    return m ? num(m[1]) : 0;
  })();
  const coats = (() => {
    const m = t.match(/(\d)\s*couches?/);
    return m ? Math.min(4, Math.max(1, Number(m[1]))) : 2;
  })();
  const room = (ROOMS.find(([k]) => t.includes(k)) || [null, ''])[1];

  const mentionsCeiling = /plafond|complet|entier|tout/.test(t);
  const mentionsWood = /boiser|plinthe|porte|fenetre|volet|huisserie/.test(t);
  const mentionsPrep = /prepar|poncage|poncer|rebouch|lessiv|enduit|ratissage/.test(t);
  const onlyWood = mentionsWood && !/mur|chambre|salon|sejour|cuisine|bureau|couloir|piece|escalier|facade/.test(t);
  const onlyCeiling = /plafond/.test(t) && !/mur|chambre|salon|sejour|cuisine|bureau|couloir|piece|escalier/.test(t);
  const walls = !onlyWood && !onlyCeiling;

  const suffix = room ? ` — ${room}` : '';
  const wallArea = area ? round2(4 * Math.sqrt(area) * 2.5 * 0.9) : 0;
  const plinth = area ? round2(4 * Math.sqrt(area)) : 0;
  const lines = [];

  if (mentionsPrep && !onlyWood) {
    lines.push({ label: `Préparation des supports (lessivage, ponçage, rebouchage)${suffix}`, qty: wallArea, unit: 'm²', price: 0 });
  }
  if (walls) {
    lines.push({ label: `Peinture murs (${coats} couches)${suffix}`, qty: wallArea, unit: 'm²', price: num(rates.wall) });
  }
  if (mentionsCeiling && !onlyWood) {
    lines.push({ label: `Peinture plafond (${coats} couches)${suffix}`, qty: area, unit: 'm²', price: num(rates.ceiling) });
  }
  if (mentionsWood) {
    lines.push({ label: `Boiseries / plinthes${suffix}`, qty: plinth, unit: 'ml', price: num(rates.wood) });
  }
  if (!lines.length) {
    lines.push({ label: raw.slice(0, 60) || 'Prestation peinture', qty: area, unit: 'm²', price: 0 });
  }

  const hints = [];
  hints.push(area ? `Surface au sol détectée : ${area} m².` : 'Aucune surface détectée : quantités laissées à 0 (à compléter).');
  if (area) hints.push('Murs estimés avec hauteur 2,50 m et 10 % d\'ouvertures déduites — à ajuster avec le calculateur de murs.');
  if (!rates.wall && !rates.ceiling && !rates.wood) hints.push('Prix unitaires à 0 € : renseignez vos tarifs dans Outils › 6 pour les pré-remplir.');
  return { lines, note: hints.join(' '), detected: { area, coats, room } };
}

/** Appelle un endpoint IA externe si configuré ; renvoie le même format que suggestLines. */
export async function suggestRemote(endpoint, prompt, rates) {
  const res = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, rates })
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  if (!Array.isArray(data.lines)) throw new Error('Réponse invalide');
  return {
    lines: data.lines.map((l) => ({ label: String(l.label || 'Prestation'), qty: num(l.qty), unit: l.unit || 'm²', price: num(l.price) })),
    note: String(data.note || ''), detected: {}
  };
}
