export const PLANS = [
  {
    id: 'pro', name: 'Pro', monthlyPrice: 19.99, yearlyTotal: 203.9, yearlyMonthlyEq: 16.99,
    quota: 150, quotaLabel: '150 req / mois',
    desc: 'Idéal pour peintres indépendants & petits chantiers avec Assistant IA.',
    features: ['Devis illimités en 3 étapes', '6 outils de calcul peinture', 'Quota IA : 150 req / mois']
  },
  {
    id: 'premium', name: 'Premium', monthlyPrice: 29.99, yearlyTotal: 305.9, yearlyMonthlyEq: 25.49,
    quota: 600, quotaLabel: '600 req / mois',
    desc: 'Plus gros quota IA et suivi client avancé pour activité régulière.',
    features: ['Tout le forfait Pro', 'Gros quota IA : 600 req / mois', 'Export & sauvegarde des devis']
  },
  {
    id: 'entreprise', name: 'Entreprise', monthlyPrice: 39.99, yearlyTotal: 407.9, yearlyMonthlyEq: 33.99,
    quota: Infinity, quotaLabel: 'Quota IA illimité',
    desc: 'Quota IA illimité + outils spécialisés multi-chantiers, équipes & marges.',
    features: ['Quota IA illimité', 'Export & sauvegarde des devis', 'Pilotage avancé des marges']
  }
];

export const getPlan = (id) => PLANS.find((p) => p.id === id) || PLANS[0];
export const canExport = (planId) => planId === 'premium' || planId === 'entreprise';
