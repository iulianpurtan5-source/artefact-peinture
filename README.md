# Artefact — Devis Peinture (v5)

App mobile/web de devis peinture : devis en 3 étapes, 6 outils de chantier, assistant IA, historique, impression PDF.

## Lancer
```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production dans dist/
npm test         # tests des calculs (devis, IA)
```

## Applications Android et iOS
Le projet utilise Capacitor pour emballer l'application web dans des projets natifs.
Après `npm install`, créez les plateformes une seule fois :
```bash
npx cap add android
npx cap add ios
```

Après chaque modification du site, synchronisez les fichiers web :
```bash
npm run mobile:sync
```

Ouvrez ensuite Android Studio ou Xcode avec `npm run android` ou `npm run ios`.
La compilation Android nécessite Android Studio et le SDK Android. La compilation et
la signature iOS nécessitent macOS et Xcode. Avant publication, remplacez
`com.artefact.peinture` dans `capacitor.config.json` par un identifiant unique qui
vous appartient.

## Ce qui est en place
- **Devis** : lignes (m², ml, forfait, u, h), remise, TVA 0/5,5/10/20 %, acompte, numérotation `DEV-AAAA-0001`, statuts, brouillon auto-sauvegardé.
- **PDF** : « Imprimer / PDF » génère un devis A4 avec l'en-tête de votre entreprise (Profil).
- **Outils** : murs (ouvertures déduites) / plafond, litres et pots, marge, chrono (basé sur l'horloge), checklist, tarifs rapides — tout est conservé.
- **Assistant IA** : analyse locale à règles (pièce, m², couches, plafond, boiseries, préparation) → lignes de devis. Quota mensuel réel par forfait (150 / 600 / illimité).
- **Agenda** : calendrier mensuel, notes / rendez-vous / chantiers / rappels par jour, lien vers un devis, pastille des tâches du jour, « Planifier » depuis un devis accepté.
- **Clients** : carnet (coordonnées), autocomplétion dans le devis, « + Devis » en un clic.
- **Statistiques** : devis, acceptés du mois, en attente, taux d'acceptation (onglet Plus).
- **Historique** : recherche, ouvrir, dupliquer, PDF, supprimer, statut.
- **Données** : stockées dans le navigateur (localStorage). Export / import JSON (forfaits Premium et Entreprise pour l'export).
- **PWA** : installable, fonctionne hors-ligne en production.

## Limites à connaître (pas de serveur)
- Les comptes sont **locaux à l'appareil** (mot de passe haché PBKDF2) : pas de synchronisation entre appareils, pas de « mot de passe oublié ». Les boutons Google / Apple de l'ancienne version ont été retirés : une vraie connexion OAuth demande un backend.
- Le **paiement** n'est plus simulé par un faux formulaire de carte. Sans configuration, l'app propose une activation **démo** clairement indiquée. Pour de vrais paiements : créez des *Payment Links* Stripe, copiez `.env.example` en `.env`, renseignez les `VITE_STRIPE_*`, et réglez la redirection Stripe sur `https://VOTRE-DOMAINE/?checkout=success&plan=pro&cycle=monthly`.
  ⚠️ Ce retour d'URL n'est pas une preuve de paiement : pour faire respecter les forfaits, il faudra un webhook Stripe côté serveur.
- L'IA locale est une estimation (hauteur 2,50 m, 10 % d'ouvertures). Pour un vrai modèle, pointez `VITE_AI_ENDPOINT` vers votre API (`POST {prompt, rates}` → `{lines:[{label,qty,unit,price}], note}`) ; ne mettez jamais de clé API dans le front.

## Structure
`index.html` (markup) · `src/main.js` (UI) · `quote.js` (calculs) · `ai.js` · `plans.js` · `storage.js` · `config.js` · `style.css` · `public/` (icône, manifest, service worker) · `tests/`
