import './style.css';
import { CONFIG } from './config.js';
import { PLANS, getPlan, canExport } from './plans.js';
import { esc, euro, num, fmt, uid } from './format.js';
import { UNITS, STATUSES, newQuote, newLine, totals, lineTotal, nextNumber } from './quote.js';
import { suggestLines, suggestRemote } from './ai.js';
import { loadRoot, saveRoot, clearRoot, hashPassword } from './storage.js';

/* ============================== État ============================== */
const DEMO_EMAIL = 'demo@artefact.app';
const TOOL_IDS = ['wallL', 'wallW', 'wallH', 'wallOpen', 'paintSurface', 'paintCoats', 'paintYield',
  'marginPrice', 'marginCost', 'chronoRate', 'rateWall', 'rateCeiling', 'rateWood'];
const QUOTE_FIELDS = {
  'q-client': 'client', 'q-address': 'address', 'q-property': 'property', 'q-vat': 'vat',
  'q-discount': 'discount', 'q-deposit': 'deposit', 'q-notes': 'notes'
};
const CHECKLIST_SIZE = 4;

const root = loadRoot() || {};
root.accounts ||= {};
root.pick ||= { planId: 'pro', cycle: 'monthly' };
root.session ||= null;

let acc = null;            // compte connecté
let quote = null;          // devis en cours d'édition
let step = 1;
let authMode = 'login';
let pendingCheckout = false;
let aiDraft = null;
let chronoTimer = null;
let persistTimer = null;
let wallArea = 0;
let ceilArea = 0;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
const clone = (o) => JSON.parse(JSON.stringify(o));
const pad2 = (n) => String(n).padStart(2, '0');

function persist() { clearTimeout(persistTimer); saveRoot(root); }
function persistSoon() { clearTimeout(persistTimer); persistTimer = setTimeout(persist, 300); }
addEventListener('pagehide', persist);
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ============================== Thème ============================== */
function applyTheme() {
  const dark = root.theme ? root.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.body.classList.toggle('dark-mode', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#06131a' : '#0284c7');
}

/* ============================== Forfaits ============================== */
const priceLabel = (p, cycle) => cycle === 'monthly'
  ? `${p.monthlyPrice.toFixed(2).replace('.', ',')} €/mois`
  : `${p.yearlyTotal.toFixed(2).replace('.', ',')} €/an`;
const cycleLabel = (c) => (c === 'monthly' ? 'Mensuel' : 'Annuel (-15%)');

function plansHTML() {
  const { planId, cycle } = root.pick;
  return PLANS.map((p) => {
    const sel = p.id === planId;
    const main = (cycle === 'monthly' ? p.monthlyPrice : p.yearlyMonthlyEq).toFixed(2).replace('.', ',') + ' € / mois';
    const sub = cycle === 'monthly'
      ? `Facturé mensuellement • ${p.quotaLabel}`
      : `Facturé ${p.yearlyTotal.toFixed(2).replace('.', ',')} € / an (-15 %) • ${p.quotaLabel}`;
    const current = acc && acc.planId === p.id ? ' <span class="tiny ok">• forfait actuel</span>' : '';
    return `
      <div role="button" tabindex="0" aria-pressed="${sel}" data-action="select-plan" data-plan="${p.id}" class="plan-card pressable ${sel ? 'selected' : ''}">
        <div class="row between" style="margin-bottom:4px;"><strong style="font-size:15px;font-weight:800;">${p.name}${current}</strong><span class="badge-plan">${sel ? '✓ Sélectionné' : p.quotaLabel}</span></div>
        <div style="font-size:19px;font-weight:900;color:#0284c7;margin-bottom:2px;">${main}</div>
        <div class="tiny muted mb8">${sub}</div>
        <div class="small mb8" style="line-height:1.35;">${p.desc}</div>
        <div class="col tiny muted" style="gap:3px;">${p.features.map((f) => `<div>• ${esc(f)}</div>`).join('')}</div>
      </div>`;
  }).join('');
}

function renderPlans() {
  const html = plansHTML();
  $('#landingPlansList').innerHTML = html;
  $('#modalPlansList').innerHTML = html;
  $$('[data-action="cycle"]').forEach((b) => b.classList.toggle('active', b.dataset.cycle === root.pick.cycle));
  const p = getPlan(root.pick.planId);
  setText('selectedPlanSummary', `Forfait : ${p.name} (${cycleLabel(root.pick.cycle)} • ${priceLabel(p, root.pick.cycle)})`);
}

function renderAccountPlan() {
  if (!acc) return;
  const p = getPlan(acc.planId);
  setText('headerPlanBadge', `${p.name} • ${cycleLabel(acc.cycle)}`);
  setText('profilePlanTag', p.name);
  setText('profilePlan', `${p.name} — ${cycleLabel(acc.cycle)} (${priceLabel(p, acc.cycle)})`);
  setText('profileBilling', {
    trial: 'Statut : essai gratuit — aucun paiement',
    demo: 'Statut : forfait activé en mode démo (aucun paiement effectué)',
    paid: 'Statut : abonnement activé après paiement Stripe'
  }[acc.billing] || '');
  renderQuota();
}

/* ============================== Authentification locale ============================== */
function showAuthError(msg) {
  const box = $('#authError');
  box.textContent = msg || '';
  box.classList.toggle('hidden', !msg);
}

function setAuthMode(mode) {
  authMode = mode;
  $('#tabLoginBtn').classList.toggle('active', mode === 'login');
  $('#tabSignupBtn').classList.toggle('active', mode === 'signup');
  $('#signupNameBox').classList.toggle('hidden', mode !== 'signup');
  $('#authPassword').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $('#authSubmit').textContent = pendingCheckout
    ? (mode === 'signup' ? 'Créer mon compte et continuer vers le forfait →' : 'Se connecter et continuer vers le forfait →')
    : (mode === 'signup' ? 'Créer mon compte' : 'Se connecter');
  showAuthError('');
}

function newAccount(email, name) {
  return {
    email, name, planId: root.pick.planId, cycle: root.pick.cycle, billing: 'trial',
    quotes: [], draft: null, counter: 0, tools: {}, checklist: Array(CHECKLIST_SIZE).fill(false),
    ai: { month: '', count: 0 }, company: { name }, chrono: { elapsed: 0, startedAt: null }, events: [], clients: []
  };
}

async function onAuthSubmit(e) {
  e.preventDefault();
  const email = $('#authEmail').value.trim().toLowerCase();
  const password = $('#authPassword').value;
  const name = $('#authName').value.trim();
  if (email === DEMO_EMAIL) return showAuthError('Cette adresse est réservée au mode démo.');
  const existing = root.accounts[email];

  if (authMode === 'signup') {
    if (existing) return showAuthError('Un compte existe déjà avec cet email : connectez-vous.');
    if (password.length < 6) return showAuthError('Le mot de passe doit contenir au moins 6 caractères.');
    const salt = uid();
    const a = newAccount(email, name || email.split('@')[0]);
    a.salt = salt;
    a.hash = await hashPassword(password, salt);
    root.accounts[email] = a;
    login(email, 'Compte créé avec succès');
  } else {
    const ok = existing && existing.hash && (await hashPassword(password, existing.salt)) === existing.hash;
    if (!ok) return showAuthError('Email ou mot de passe incorrect.');
    login(email, 'Connexion réussie');
  }
  $('#authPassword').value = '';
}

function login(email, msg) {
  root.session = email;
  persist();
  enterApp(msg);
  if (pendingCheckout) { pendingCheckout = false; openCheckout(); }
}

function demoLogin() {
  root.accounts[DEMO_EMAIL] ||= { ...newAccount(DEMO_EMAIL, 'Mode Démo'), demo: true };
  pendingCheckout = false;
  login(DEMO_EMAIL, 'Mode Démo activé (tout à 0 €)');
}

function logout() {
  flushChrono();
  clearInterval(chronoTimer); chronoTimer = null;
  persist();
  root.session = null; acc = null; quote = null;
  persist();
  $('#internalApp').classList.add('hidden');
  $('#bottomNav').classList.add('hidden');
  $('#landingView').classList.remove('hidden');
  closeModals();
  renderPlans();
  scrollTo({ top: 0 });
  toast("Retour à l'accueil");
}

/* ============================== Entrée dans l'app ============================== */
function enterApp(msg) {
  acc = root.accounts[root.session];
  acc.tools ||= {}; acc.company ||= {}; acc.quotes ||= []; acc.events ||= []; acc.clients ||= [];
  acc.checklist ||= Array(CHECKLIST_SIZE).fill(false);
  acc.chrono ||= { elapsed: 0, startedAt: null };
  applyStripeReturn();

  quote = acc.draft ? clone(acc.draft) : newQuote();
  $('#landingView').classList.add('hidden');
  $('#internalApp').classList.remove('hidden');
  $('#bottomNav').classList.remove('hidden');

  setText('profileName', acc.name || 'Utilisateur');
  setText('profileEmail', acc.demo ? 'Compte de démonstration (local)' : acc.email);
  restoreTools();
  fillQuoteForm();
  renderLines();
  renderAccountPlan();
  renderHistory();
  renderProfile();
  renderAgenda();
  renderClients();
  renderChrono();
  if (acc.chrono.startedAt) startTicker();
  setStep(1);
  selectTab('devis');
  if (msg) toast(msg);
}

/* Retour de Stripe : ?checkout=success&plan=pro&cycle=monthly */
function applyStripeReturn() {
  const r = root.stripeReturn;
  if (!r || !acc || acc.demo) return;
  if (PLANS.some((p) => p.id === r.plan)) {
    acc.planId = r.plan;
    acc.cycle = r.cycle === 'yearly' ? 'yearly' : 'monthly';
    acc.billing = 'paid';
    toast(`Forfait ${getPlan(r.plan).name} activé`);
  }
  delete root.stripeReturn;
  persist();
}

/* ============================== Navigation ============================== */
function selectTab(name) {
  $$('.app-tab').forEach((el) => el.classList.toggle('hidden', el.id !== 'view-' + name));
  const navTab = ['historique', 'clients', 'profil'].includes(name) ? 'plus' : name;
  $$('.bnav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === navTab));
  if (name === 'agenda') renderAgenda();
  if (name === 'plus') renderStats();
  if (name === 'clients') renderClients();
  if (name === 'historique') renderHistory();
  if (name === 'ia') renderQuota();
  if (name === 'profil') renderProfile();
  scrollTo({ top: 0 });
}

function setStep(n) {
  step = n;
  $$('[data-action="step"]').forEach((b) => {
    if (b.classList.contains('seg-btn')) b.classList.toggle('active', Number(b.dataset.step) === n);
  });
  [1, 2, 3].forEach((i) => $('#quoteStep' + i).classList.toggle('hidden', i !== n));
  recalc();
}

function closeModals() {
  if (confirmResolve) settleConfirm(false);
  $$('.modal-backdrop').forEach((m) => m.classList.remove('open'));
}

/* Confirmation dans la page (confirm() natif est bloqué dans certains contextes). */
let confirmResolve = null;
function askConfirm(msg) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    setText('confirmMsg', msg);
    $('#confirmModal').classList.add('open');
  });
}
function settleConfirm(v) {
  $('#confirmModal').classList.remove('open');
  const r = confirmResolve; confirmResolve = null;
  if (r) r(v);
}

/* ============================== Devis ============================== */
function fillQuoteForm() {
  for (const [id, field] of Object.entries(QUOTE_FIELDS)) $('#' + id).value = String(quote[field] ?? '');
}

const unitOptions = (sel) => UNITS.map((u) => `<option${u === sel ? ' selected' : ''}>${esc(u)}</option>`).join('');

function renderLines() {
  $('#quoteLines').innerHTML = quote.lines.map((l) => `
    <div class="line-card" data-id="${esc(l.id)}">
      <div class="row between mb8">
        <input type="text" class="input-field" style="font-weight:700;" aria-label="Désignation" data-f="label" value="${esc(l.label)}" placeholder="Désignation" />
        <button type="button" data-action="del-line" data-id="${esc(l.id)}" class="btn-secondary btn-sm pressable" aria-label="Supprimer la ligne">Suppr.</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr .9fr 1fr 1.1fr;gap:6px;align-items:end;">
        <div><label class="lbl-s muted" style="font-size:10px;">Quantité</label><input type="number" inputmode="decimal" min="0" step="0.1" class="input-field" data-f="qty" value="${l.qty}" /></div>
        <div><label class="lbl-s muted" style="font-size:10px;">Unité</label><select class="input-field" data-f="unit">${unitOptions(l.unit)}</select></div>
        <div><label class="lbl-s muted" style="font-size:10px;">Prix unit. €</label><input type="number" inputmode="decimal" min="0" step="0.5" class="input-field" data-f="price" value="${l.price}" /></div>
        <div style="text-align:right;"><div class="muted" style="font-size:10px;">Total HT</div><div class="ok" data-sub style="font-weight:800;font-size:13px;">${euro(lineTotal(l))}</div></div>
      </div>
    </div>`).join('');
}

const isBlankLine = (l) => !num(l.qty) && !num(l.price) && (!l.label || l.label === 'Travaux de peinture');

function addLines(lines, { force = false } = {}) {
  if (!force && quote.lines.every(isBlankLine)) quote.lines = [];
  lines.forEach((l) => quote.lines.push(newLine({
    label: l.label || 'Prestation peinture', qty: num(l.qty), unit: UNITS.includes(l.unit) ? l.unit : 'm²', price: num(l.price)
  })));
  if (!quote.lines.length) quote.lines = [newLine({ label: 'Travaux de peinture' })];
  renderLines();
  recalc();
}

function removeLine(id) {
  quote.lines = quote.lines.filter((l) => l.id !== id);
  if (!quote.lines.length) quote.lines = [newLine({ label: 'Travaux de peinture' })];
  renderLines();
  recalc();
}

function recalc() {
  if (!quote) return;
  const t = totals(quote);
  const n = quote.lines.length;
  setText('quoteLinesCount', `${n} ligne${n > 1 ? 's' : ''}`);
  setText('bannerNumber', quote.number ? `Devis ${quote.number}` : 'Nouveau devis');
  setText('bannerTTC', euro(t.ttc));
  setText('bannerHT', euro(t.netHT));
  setText('bannerVAT', euro(t.vat));
  setText('bannerDisc', euro(t.discount));
  setText('recapClient', quote.client.trim() || 'Non renseigné');
  setText('recapRaw', euro(t.rawHT));
  setText('recapDisc', euro(t.discount));
  setText('recapNet', euro(t.netHT));
  setText('recapVatRate', `${String(quote.vat).replace('.', ',')} %`);
  setText('recapVAT', euro(t.vat));
  setText('recapTTC', euro(t.ttc));
  setText('recapDeposit', euro(t.deposit));
  setText('recapBalance', euro(t.balance));
  if (acc) { acc.draft = quote; persistSoon(); }
}

function onQuoteField(e) {
  const field = QUOTE_FIELDS[e.target.id];
  if (!field) return;
  const v = e.target.value;
  if (field === 'vat') quote.vat = Number(v) || 0;
  else if (field === 'discount') quote.discount = num(v);
  else if (field === 'deposit') quote.deposit = Math.min(100, num(v));
  else quote[field] = v;
  if (field === 'client' && !quote.address.trim()) {
    const c = acc.clients.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
    if (c?.address) { quote.address = c.address; $('#q-address').value = c.address; }
  }
  recalc();
}

function onLineInput(e) {
  const card = e.target.closest('.line-card');
  const f = e.target.dataset.f;
  if (!card || !f) return;
  const line = quote.lines.find((l) => l.id === card.dataset.id);
  if (!line) return;
  line[f] = f === 'qty' || f === 'price' ? num(e.target.value) : e.target.value;
  card.querySelector('[data-sub]').textContent = euro(lineTotal(line));
  recalc();
}

const savedCopy = () => acc.quotes.find((q) => q.id === quote.id);
const stable = (q) => JSON.stringify({ ...q, updatedAt: 0 });
const hasContent = () => totals(quote).rawHT > 0 || quote.client.trim() || quote.address.trim();
const isUnsaved = () => hasContent() && (!savedCopy() || stable(savedCopy()) !== stable(quote));

function saveQuote() {
  if (!quote.number) { acc.counter = (acc.counter || 0) + 1; quote.number = nextNumber(acc.counter); }
  quote.updatedAt = Date.now();
  const snap = clone(quote);
  const i = acc.quotes.findIndex((q) => q.id === snap.id);
  if (i >= 0) acc.quotes[i] = snap; else acc.quotes.unshift(snap);
  persist();
  recalc();
  renderHistory();
  toast(`Devis ${quote.number} sauvegardé`);
}

async function startNewQuote(force = false) {
  if (!force && isUnsaved() && !(await askConfirm("Le devis en cours n'est pas sauvegardé. Le remplacer par un nouveau devis ?"))) return;
  quote = newQuote();
  fillQuoteForm();
  renderLines();
  setStep(1);
  persist();
  toast('Nouveau devis à 0 €');
}

async function openQuote(id) {
  const q = acc.quotes.find((x) => x.id === id);
  if (!q) return;
  if (isUnsaved() && quote.id !== id && !(await askConfirm("Le devis en cours n'est pas sauvegardé. L'abandonner pour ouvrir celui-ci ?"))) return;
  quote = clone(q);
  fillQuoteForm();
  renderLines();
  selectTab('devis');
  setStep(3);
}

function duplicateQuote(id) {
  const q = acc.quotes.find((x) => x.id === id);
  if (!q) return;
  quote = { ...clone(q), id: uid(), number: null, status: 'brouillon', createdAt: Date.now(), updatedAt: Date.now() };
  quote.lines = quote.lines.map((l) => ({ ...l, id: uid() }));
  fillQuoteForm();
  renderLines();
  selectTab('devis');
  setStep(3);
  toast('Devis dupliqué — modifiez puis sauvegardez');
}

/* ============================== Historique ============================== */
function renderHistory() {
  if (!acc) return;
  const q = $('#historySearch').value.toLowerCase().trim();
  const all = [...acc.quotes].sort((a, b) => b.updatedAt - a.updatedAt);
  const items = all.filter((h) => [h.client, h.address, h.number].some((s) => String(s || '').toLowerCase().includes(q)));
  const accepted = all.filter((h) => h.status === 'accepté').reduce((s, h) => s + totals(h).ttc, 0);
  setText('historyStats', all.length ? `${all.length} devis${accepted ? ' • ' + euro(accepted) + ' acceptés' : ''}` : '0 devis');
  if (!items.length) {
    $('#historyList').innerHTML = `<div class="card small muted" style="text-align:center;">${all.length ? 'Aucun résultat.' : 'Aucun devis enregistré pour le moment (0 €).'}</div>`;
    return;
  }
  $('#historyList').innerHTML = items.map((h) => `
    <div class="card" data-id="${esc(h.id)}">
      <div class="row between" style="align-items:flex-start;gap:10px;">
        <div style="min-width:0;">
          <div class="tiny muted" style="font-weight:700;">${esc(h.number || 'Brouillon')} • ${new Date(h.updatedAt).toLocaleDateString('fr-FR')}</div>
          <div style="font-weight:800;font-size:14px;overflow-wrap:anywhere;">${esc(h.client || 'Client sans nom')}</div>
          <div class="small muted" style="overflow-wrap:anywhere;">${esc(h.address || 'Adresse non précisée')}</div>
        </div>
        <div class="ok" style="font-weight:900;font-size:15px;white-space:nowrap;">${euro(totals(h).ttc)}</div>
      </div>
      <div class="row between wrap mt8" style="gap:6px;">
        <select class="input-field status-sel" data-status-for="${esc(h.id)}" aria-label="Statut du devis">${STATUSES.map((s) => `<option${s === h.status ? ' selected' : ''}>${s}</option>`).join('')}</select>
        <div class="row" style="gap:6px;">
          <button type="button" data-action="open-quote" data-id="${esc(h.id)}" class="btn-secondary btn-sm pressable">Ouvrir</button>
          ${h.status === 'accepté' ? `<button type="button" data-action="plan-quote" data-id="${esc(h.id)}" class="btn-secondary btn-sm pressable">Planifier</button>` : ''}
          <button type="button" data-action="dup-quote" data-id="${esc(h.id)}" class="btn-secondary btn-sm pressable">Dupliquer</button>
          <button type="button" data-action="print-quote" data-id="${esc(h.id)}" class="btn-secondary btn-sm pressable">PDF</button>
          <button type="button" data-action="del-quote" data-id="${esc(h.id)}" class="btn-secondary btn-sm pressable" style="color:#dc2626;" aria-label="Supprimer">✕</button>
        </div>
      </div>
    </div>`).join('');
}

async function deleteQuote(id) {
  const q = acc.quotes.find((x) => x.id === id);
  if (!q || !(await askConfirm(`Supprimer le devis ${q.number || ''} de ${q.client || 'client sans nom'} ?`))) return;
  acc.quotes = acc.quotes.filter((x) => x.id !== id);
  persist();
  renderHistory();
  toast('Devis supprimé');
}

/* ============================== Impression / PDF ============================== */
function printHTML(q) {
  const t = totals(q);
  const co = acc.company || {};
  const rows = q.lines.filter((l) => l.label || num(l.qty) || num(l.price)).map((l) => `
    <tr><td>${esc(l.label)}</td><td class="r">${fmt(num(l.qty), 2)}</td><td>${esc(l.unit)}</td><td class="r">${euro(num(l.price))}</td><td class="r">${euro(lineTotal(l))}</td></tr>`).join('');
  const vatLine = num(q.vat) === 0 ? 'TVA non applicable (0 %)' : `TVA ${String(q.vat).replace('.', ',')} %`;
  return `
  <div class="pd">
    <div class="pd-head">
      <div>
        <h1>${esc(co.name || acc.name || 'Entreprise')}</h1>
        <div>${esc(co.address || '')}</div>
        <div>${[co.phone, co.email].filter(Boolean).map(esc).join(' • ')}</div>
        ${co.siret ? `<div>SIRET : ${esc(co.siret)}</div>` : ''}
      </div>
      <div class="pd-box">
        <div style="font-size:16px;font-weight:800;">DEVIS ${esc(q.number || '(brouillon)')}</div>
        <div>Date : ${new Date(q.updatedAt || Date.now()).toLocaleDateString('fr-FR')}</div>
        <div>Validité : 30 jours</div>
        <hr style="border:none;border-top:1px solid #ccc;margin:6px 0;" />
        <div><strong>${esc(q.client || 'Client')}</strong></div>
        <div>Chantier : ${esc(q.address || '—')}</div>
        <div>${esc(q.property)}</div>
      </div>
    </div>
    <table>
      <thead><tr><th>Désignation</th><th class="r">Qté</th><th>Unité</th><th class="r">PU HT</th><th class="r">Total HT</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5">—</td></tr>'}</tbody>
    </table>
    <div class="tot">
      <div><span>Total HT</span><span>${euro(t.rawHT)}</span></div>
      ${t.discount ? `<div><span>Remise</span><span>- ${euro(t.discount)}</span></div><div><span>Net HT</span><span>${euro(t.netHT)}</span></div>` : ''}
      <div><span>${vatLine}</span><span>${euro(t.vat)}</span></div>
      <div class="ttc"><span>Total TTC</span><span>${euro(t.ttc)}</span></div>
      ${t.deposit ? `<div><span>Acompte (${num(q.deposit)} %)</span><span>${euro(t.deposit)}</span></div><div><span>Solde</span><span>${euro(t.balance)}</span></div>` : ''}
    </div>
    ${q.notes ? `<p><strong>Notes :</strong> ${esc(q.notes).replace(/\n/g, '<br>')}</p>` : ''}
    <div class="sign"><div>Bon pour accord, date et signature du client :</div><div>Signature de l'entreprise :</div></div>
    <div class="foot">Devis établi avec Artefact.</div>
  </div>`;
}

function printQuote(q) {
  $('#printDoc').innerHTML = printHTML(q);
  const prev = document.title;
  document.title = `Devis ${q.number || 'brouillon'}${q.client ? ' - ' + q.client : ''}`;
  const restore = () => { document.title = prev; removeEventListener('afterprint', restore); };
  addEventListener('afterprint', restore);
  setTimeout(() => print(), 50);
}

/* ============================== Outils ============================== */
const val = (id) => num($('#' + id).value);
const rates = () => ({ wall: num(acc?.tools.rateWall), ceiling: num(acc?.tools.rateCeiling), wood: num(acc?.tools.rateWood) });

function restoreTools() {
  TOOL_IDS.forEach((id) => { $('#' + id).value = acc.tools[id] ?? 0; });
  $$('.chk').forEach((c) => { c.checked = Boolean(acc.checklist[Number(c.dataset.i)]); });
  calcWall(); calcPaint(); calcMargin(); updateRateLabels(); updateChecklist(); renderChronoCost();
}

function onToolInput(e) {
  if (!TOOL_IDS.includes(e.target.id)) return;
  acc.tools[e.target.id] = e.target.value;
  persistSoon();
  if (/^wall/.test(e.target.id)) calcWall();
  if (/^paint/.test(e.target.id)) calcPaint();
  if (/^margin/.test(e.target.id)) calcMargin();
  if (/^rate/.test(e.target.id)) updateRateLabels();
  if (e.target.id === 'chronoRate') renderChronoCost();
}

function calcWall() {
  const l = val('wallL'), w = val('wallW'), h = val('wallH'), o = val('wallOpen');
  wallArea = Math.max(0, 2 * (l + w) * h - o);
  ceilArea = l * w;
  setText('wallAreaOut', fmt(wallArea, 2) + ' m²');
  setText('ceilAreaOut', fmt(ceilArea, 2) + ' m²');
}

function calcPaint() {
  const s = val('paintSurface'), c = val('paintCoats'), y = val('paintYield');
  const liters = s > 0 && c > 0 && y > 0 ? Math.round(((s * c) / y) * 100) / 100 : 0;
  let pots10 = Math.floor(liters / 10);
  let pots25 = Math.ceil(Math.round((liters - pots10 * 10) * 100) / 100 / 2.5);
  if (pots25 >= 4) { pots10 += 1; pots25 = 0; }
  setText('paintLiters', fmt(liters, 1) + ' L');
  setText('paintPots10', String(pots10));
  setText('paintPots25', String(pots25));
}

function calcMargin() {
  const price = val('marginPrice'), cost = val('marginCost');
  const profit = price - cost;
  setText('marginProfit', euro(profit));
  setText('marginRate', fmt(price > 0 ? (profit / price) * 100 : 0, 1) + ' %');
}

function updateRateLabels() {
  setText('lblRateWall', fmt(val('rateWall'), val('rateWall') % 1 ? 2 : 0));
  setText('lblRateCeiling', fmt(val('rateCeiling'), val('rateCeiling') % 1 ? 2 : 0));
  setText('lblRateWood', fmt(val('rateWood'), val('rateWood') % 1 ? 2 : 0));
}

function updateChecklist() {
  const done = acc.checklist.filter(Boolean).length;
  setText('checklistPct', Math.round((done / CHECKLIST_SIZE) * 100) + ' %');
}

/* Chronomètre basé sur l'horloge (reste juste même si l'onglet est en arrière-plan). */
const chronoMs = () => acc.chrono.elapsed + (acc.chrono.startedAt ? Date.now() - acc.chrono.startedAt : 0);
function flushChrono() {
  if (acc?.chrono?.startedAt) { acc.chrono.elapsed = chronoMs(); acc.chrono.startedAt = Date.now(); }
}
function renderChrono() {
  const s = Math.floor(chronoMs() / 1000);
  setText('chronoDisplay', `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`);
  renderChronoCost();
}
function renderChronoCost() {
  if (acc) setText('chronoCost', euro((chronoMs() / 3600000) * val('chronoRate')));
}
function startTicker() { clearInterval(chronoTimer); chronoTimer = setInterval(renderChrono, 500); }

/* ============================== Assistant IA ============================== */
function quotaInfo() {
  const d = new Date();
  const month = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  if (!acc.ai || acc.ai.month !== month) acc.ai = { month, count: 0 };
  const limit = getPlan(acc.planId).quota;
  return { used: acc.ai.count, limit, left: limit - acc.ai.count };
}

function renderQuota() {
  if (!acc) return;
  const { used, limit } = quotaInfo();
  const unlimited = !Number.isFinite(limit);
  setText('aiQuotaBadge', unlimited ? `${used} utilisées • illimité` : `${used} / ${limit} ce mois`);
  setText('profileQuota', unlimited ? `Illimité (${used} ce mois)` : `${used} / ${limit} requêtes ce mois`);
  $('#aiMeter').style.width = unlimited ? '100%' : Math.min(100, (used / limit) * 100) + '%';
}

async function generateAi() {
  const prompt = $('#aiPrompt').value.trim();
  if (!prompt) return toast('Décrivez d\'abord le chantier');
  const q = quotaInfo();
  if (q.left <= 0) {
    toast('Quota IA du mois atteint — passez à un forfait supérieur');
    return openPlans();
  }
  const btn = $('#aiGo');
  btn.disabled = true; btn.textContent = 'Analyse en cours…';
  try {
    let res;
    if (CONFIG.aiEndpoint) {
      try { res = await suggestRemote(CONFIG.aiEndpoint, prompt, rates()); }
      catch { toast('IA distante indisponible — analyse locale utilisée'); }
    }
    res ||= suggestLines(prompt, rates());
    acc.ai.count += 1;
    persist();
    aiDraft = res;
    $('#aiLines').innerHTML = res.lines.map((l) => `
      <div class="soft-box" style="padding:8px 10px;"><div style="font-weight:700;">${esc(l.label)}</div>
      <div class="small muted">${fmt(num(l.qty), 2)} ${esc(l.unit)} × ${euro(num(l.price))} = <strong>${euro(num(l.qty) * num(l.price))}</strong></div></div>`).join('');
    setText('aiNote', res.note);
    $('#aiResult').classList.remove('hidden');
    renderQuota();
  } finally {
    btn.disabled = false; btn.textContent = 'Générer la proposition';
  }
}

/* ============================== Paiement / activation ============================== */
function openPlans() {
  if (acc) root.pick = { planId: acc.planId, cycle: acc.cycle };
  renderPlans();
  $('#plansModal').classList.add('open');
}

function openCheckout() {
  const p = getPlan(root.pick.planId);
  const link = CONFIG.stripeLinks[p.id]?.[root.pick.cycle];
  setText('coEmail', acc && !acc.demo ? acc.email : 'Mode démo');
  setText('coPlan', `${p.name} (${cycleLabel(root.pick.cycle)})`);
  setText('coPrice', priceLabel(p, root.pick.cycle));
  setText('checkoutBadge', link ? 'PAIEMENT SÉCURISÉ STRIPE' : 'MODE DÉMONSTRATION');
  $('#coStripe').classList.toggle('hidden', !link);
  $('#coDemo').classList.toggle('hidden', Boolean(link));
  $('#checkoutModal').classList.add('open');
}

function payWithStripe() {
  const p = getPlan(root.pick.planId);
  const link = CONFIG.stripeLinks[p.id]?.[root.pick.cycle];
  let url;
  try { url = new URL(link); } catch { return toast('Lien de paiement invalide'); }
  if (url.protocol !== 'https:') return toast('Lien de paiement invalide');
  if (acc && !acc.demo) { url.searchParams.set('prefilled_email', acc.email); url.searchParams.set('client_reference_id', acc.email); }
  location.href = url.toString();
}

function activateDemoPlan() {
  acc.planId = root.pick.planId;
  acc.cycle = root.pick.cycle;
  acc.billing = 'demo';
  persist();
  closeModals();
  renderAccountPlan();
  renderPlans();
  toast(`Forfait ${getPlan(acc.planId).name} activé (démo)`);
}

/* ============================== Profil & données ============================== */
function renderProfile() {
  if (!acc) return;
  const c = acc.company;
  ['name', 'address', 'siret', 'phone', 'email'].forEach((k) => { $('#co-' + k).value = c[k] || ''; });
}

function exportData() {
  if (!canExport(acc.planId)) {
    toast('Export réservé aux forfaits Premium et Entreprise');
    return openPlans();
  }
  const data = {
    app: 'artefact', version: 2, exportedAt: new Date().toISOString(),
    account: { name: acc.name, email: acc.email, company: acc.company, counter: acc.counter, tools: acc.tools, quotes: acc.quotes, events: acc.events, clients: acc.clients }
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `artefact-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Sauvegarde exportée');
}

async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    const quotes = data?.account?.quotes;
    if (data?.app !== 'artefact' || !Array.isArray(quotes)) throw new Error('format');
    let added = 0;
    for (const q of quotes) {
      if (!q?.id || !Array.isArray(q.lines)) continue;
      const i = acc.quotes.findIndex((x) => x.id === q.id);
      if (i < 0) { acc.quotes.push(q); added++; }
      else if ((q.updatedAt || 0) > (acc.quotes[i].updatedAt || 0)) { acc.quotes[i] = q; added++; }
    }
    for (const key of ['events', 'clients']) {
      for (const it of data.account[key] || []) {
        if (it?.id && !acc[key].some((x) => x.id === it.id)) acc[key].push(it);
      }
    }
    acc.counter = Math.max(acc.counter || 0, Number(data.account.counter) || 0);
    if (data.account.company && !acc.company.name) acc.company = { ...data.account.company };
    persist(); renderHistory(); renderProfile(); renderAgenda(); renderClients();
    toast(`${added} devis importé${added > 1 ? 's' : ''}`);
  } catch {
    toast('Fichier de sauvegarde invalide');
  }
}

/* ============================== Actions (délégation) ============================== */
const ACTIONS = {
  'toggle-theme': () => { root.theme = document.body.classList.contains('dark-mode') ? 'light' : 'dark'; applyTheme(); persist(); },
  'go-plans': () => $('#forfaitsSection').scrollIntoView({ behavior: 'smooth' }),
  'go-auth': (el) => { setAuthMode(el.dataset.mode); $('#authSection').scrollIntoView({ behavior: 'smooth' }); },
  'auth-tab': (el) => setAuthMode(el.dataset.mode),
  demo: demoLogin,
  logout,
  cycle: (el) => { root.pick.cycle = el.dataset.cycle; persist(); renderPlans(); },
  'select-plan': (el) => { root.pick.planId = el.dataset.plan; persist(); renderPlans(); },
  subscribe: () => {
    if (!acc) { pendingCheckout = true; setAuthMode('signup'); $('#authSection').scrollIntoView({ behavior: 'smooth' }); toast('Créez votre compte pour souscrire'); }
    else openCheckout();
  },
  'open-plans': openPlans,
  'to-checkout': () => { $('#plansModal').classList.remove('open'); openCheckout(); },
  'pay-stripe': payWithStripe,
  'activate-demo': activateDemoPlan,
  'close-modal': closeModals,
  tab: (el) => selectTab(el.dataset.tab),
  step: (el) => setStep(Number(el.dataset.step)),
  'add-line': (el) => { addLines([{ label: el.dataset.label, unit: el.dataset.unit || 'm²', qty: 0, price: 0 }], { force: el.dataset.label === 'Travaux de peinture' }); },
  'del-line': (el) => removeLine(el.dataset.id),
  'save-quote': saveQuote,
  'print-current': () => printQuote(quote),
  'new-quote': () => startNewQuote(),
  'open-quote': (el) => openQuote(el.dataset.id),
  'dup-quote': (el) => duplicateQuote(el.dataset.id),
  'print-quote': (el) => { const q = acc.quotes.find((x) => x.id === el.dataset.id); if (q) printQuote(q); },
  'del-quote': (el) => deleteQuote(el.dataset.id),
  'send-wall': () => sendArea('Peinture murs', wallArea, rates().wall),
  'send-ceil': () => sendArea('Peinture plafond', ceilArea, rates().ceiling),
  'wall-to-paint': () => {
    if (!wallArea) return toast('Renseignez d\'abord les dimensions');
    $('#paintSurface').value = fmt(wallArea, 2).replace(/\s/g, '').replace(',', '.');
    acc.tools.paintSurface = $('#paintSurface').value; persistSoon(); calcPaint();
    toast('Surface reportée dans le calcul des litres');
  },
  'margin-from-quote': () => {
    $('#marginPrice').value = totals(quote).netHT; acc.tools.marginPrice = $('#marginPrice').value; persistSoon(); calcMargin();
  },
  'chrono-start': () => { if (!acc.chrono.startedAt) { acc.chrono.startedAt = Date.now(); persist(); startTicker(); toast('Chronomètre lancé'); } },
  'chrono-pause': () => { if (acc.chrono.startedAt) { acc.chrono.elapsed = chronoMs(); acc.chrono.startedAt = null; clearInterval(chronoTimer); persist(); renderChrono(); toast('Chronomètre en pause'); } },
  'chrono-reset': () => { acc.chrono = { elapsed: 0, startedAt: null }; clearInterval(chronoTimer); persist(); renderChrono(); toast('Chronomètre remis à 0'); },
  'checklist-reset': () => { acc.checklist = Array(CHECKLIST_SIZE).fill(false); $$('.chk').forEach((c) => { c.checked = false; }); persist(); updateChecklist(); },
  'rate-line': (el) => {
    const k = el.dataset.kind;
    const spec = { wall: ['Peinture murale', 'm²'], ceiling: ['Peinture plafond', 'm²'], wood: ['Boiseries', 'ml'] }[k];
    addLines([{ label: spec[0], unit: spec[1], qty: 0, price: rates()[k] }]);
    selectTab('devis'); setStep(2);
  },
  'ai-fill': (el) => { $('#aiPrompt').value = el.dataset.text; },
  'ai-generate': generateAi,
  'ai-insert': () => {
    if (!aiDraft) return;
    addLines(aiDraft.lines);
    aiDraft = null;
    $('#aiResult').classList.add('hidden');
    selectTab('devis'); setStep(2);
    toast('Lignes ajoutées au devis');
  },
  export: exportData,
  import: () => $('#importFile').click(),
  wipe: async () => {
    if (!(await askConfirm('Effacer TOUS les comptes et devis enregistrés sur cet appareil ? Cette action est irréversible.'))) return;
    clearRoot(); location.reload();
  },
  'confirm-yes': () => settleConfirm(true),
  'confirm-no': () => settleConfirm(false)
};

function sendArea(label, qty, price) {
  if (!qty) return toast('Renseignez d\'abord les dimensions');
  addLines([{ label, qty: Math.round(qty * 100) / 100, unit: 'm²', price }]);
  selectTab('devis'); setStep(2);
  toast('Ligne ajoutée au devis');
}


/* ============================== Agenda ============================== */
const EVENT_TYPES = { chantier: 'Chantier', rdv: 'Rendez-vous', rappel: 'Rappel', note: 'Note' };
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const longDate = (s) => parseYmd(s).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
let calMonth = new Date(); calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth(), 1);
let calSel = ymd(new Date());
let editingEventId = null;
let editingClientId = null;

const evSort = (a, b) => (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99'));

function eventHTML(e, showDate) {
  const q = e.quoteId && acc.quotes.find((x) => x.id === e.quoteId);
  return `
    <div class="ev ${e.done ? 'done' : ''}">
      <input type="checkbox" data-action="event-toggle" data-id="${esc(e.id)}" ${e.done ? 'checked' : ''} aria-label="Terminé" />
      <div class="ev-body">
        <div class="ev-t"><i class="dot t-${esc(e.type)}"></i> ${esc(e.title)}</div>
        <div class="tiny muted">${showDate ? esc(longDate(e.date)) + ' • ' : ''}${e.time ? esc(e.time) + ' • ' : ''}${esc(EVENT_TYPES[e.type] || '')}</div>
        ${e.note ? `<div class="small" style="margin-top:3px;overflow-wrap:anywhere;white-space:pre-wrap;">${esc(e.note)}</div>` : ''}
        ${q ? `<button type="button" data-action="open-quote" data-id="${esc(q.id)}" class="btn-secondary btn-sm pressable mt8">Devis ${esc(q.number || '')} • ${esc(q.client || '')}</button>` : ''}
      </div>
      <button type="button" data-action="event-edit" data-id="${esc(e.id)}" class="btn-secondary btn-sm pressable" aria-label="Modifier">✎</button>
    </div>`;
}

function renderAgenda() {
  if (!acc) return;
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  setText('calTitle', calMonth.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }));
  const offset = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const total = Math.ceil((offset + days) / 7) * 7;
  const today = ymd(new Date());
  const byDate = {};
  acc.events.forEach((e) => { (byDate[e.date] ||= []).push(e); });
  let html = '';
  for (let i = 0; i < total; i++) {
    const d = i - offset + 1;
    if (d < 1 || d > days) { html += '<span class="cal-day blank"></span>'; continue; }
    const key = `${y}-${pad2(m + 1)}-${pad2(d)}`;
    const evs = byDate[key] || [];
    const types = [...new Set(evs.map((e) => e.type))].slice(0, 3);
    html += `<button type="button" data-action="cal-day" data-date="${key}" class="cal-day ${key === today ? 'today' : ''} ${key === calSel ? 'sel' : ''}" aria-label="${esc(longDate(key))}${evs.length ? ', ' + evs.length + ' entrée(s)' : ''}"><span>${d}</span><span class="dots">${types.map((t) => `<i class="dot t-${t}"></i>`).join('')}</span></button>`;
  }
  $('#calGrid').innerHTML = html;

  setText('dayTitle', longDate(calSel));
  const dayEvents = (byDate[calSel] || []).sort(evSort);
  $('#dayList').innerHTML = dayEvents.length
    ? dayEvents.map((e) => eventHTML(e, false)).join('')
    : '<div class="small muted">Rien de prévu ce jour. Ajoutez un chantier, un rendez-vous, un rappel ou une note.</div>';

  const up = acc.events.filter((e) => !e.done && e.date >= today).sort(evSort).slice(0, 6);
  $('#upcomingList').innerHTML = up.length ? up.map((e) => eventHTML(e, true)).join('') : '<div class="small muted">Aucune entrée à venir.</div>';

  const due = acc.events.filter((e) => !e.done && e.date <= today).length;
  const badge = $('#agendaBadge');
  badge.textContent = due > 9 ? '9+' : String(due);
  badge.classList.toggle('hidden', due === 0);
}

function openEventForm(date, pre = {}, id = null) {
  editingEventId = id;
  const e = id ? acc.events.find((x) => x.id === id) : null;
  setText('eventTitleH', e ? "Modifier l'entrée" : 'Nouvelle entrée');
  $('#ev-title').value = e?.title ?? pre.title ?? '';
  $('#ev-date').value = e?.date ?? date;
  $('#ev-time').value = e?.time ?? '';
  $('#ev-type').value = e?.type ?? pre.type ?? 'chantier';
  $('#ev-note').value = e?.note ?? '';
  const sel = [...acc.quotes].sort((a, b) => b.updatedAt - a.updatedAt);
  $('#ev-quote').innerHTML = '<option value="">Aucun</option>' + sel.map((q) => `<option value="${esc(q.id)}">${esc(q.number || 'Brouillon')} — ${esc(q.client || 'sans nom')}</option>`).join('');
  $('#ev-quote').value = e?.quoteId ?? pre.quoteId ?? '';
  $('#ev-delete').classList.toggle('hidden', !e);
  $('#eventModal').classList.add('open');
  setTimeout(() => $('#ev-title').focus(), 50);
}

function saveEvent(ev) {
  ev.preventDefault();
  const data = {
    title: $('#ev-title').value.trim(), date: $('#ev-date').value, time: $('#ev-time').value,
    type: $('#ev-type').value, note: $('#ev-note').value.trim(), quoteId: $('#ev-quote').value || null
  };
  if (!data.title || !data.date) return;
  if (editingEventId) Object.assign(acc.events.find((x) => x.id === editingEventId), data);
  else acc.events.push({ id: uid(), done: false, ...data });
  calSel = data.date;
  calMonth = new Date(parseYmd(data.date).getFullYear(), parseYmd(data.date).getMonth(), 1);
  persist(); closeModals(); renderAgenda();
  toast('Agenda mis à jour');
}

async function deleteEvent() {
  const e = acc.events.find((x) => x.id === editingEventId);
  if (!e) return;
  $('#eventModal').classList.remove('open');
  if (!(await askConfirm(`Supprimer « ${e.title} » ?`))) return;
  acc.events = acc.events.filter((x) => x.id !== e.id);
  persist(); renderAgenda(); toast('Entrée supprimée');
}

/* ============================== Clients ============================== */
function renderClients() {
  if (!acc) return;
  $('#clientDatalist').innerHTML = acc.clients.map((c) => `<option value="${esc(c.name)}"></option>`).join('');
  const q = $('#clientSearch').value.toLowerCase().trim();
  const items = [...acc.clients].sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    .filter((c) => [c.name, c.phone, c.email, c.address].some((s) => String(s || '').toLowerCase().includes(q)));
  if (!items.length) {
    $('#clientList').innerHTML = `<div class="card small muted" style="text-align:center;">${acc.clients.length ? 'Aucun résultat.' : 'Aucun client pour le moment. Ajoutez-en un pour le retrouver dans vos devis.'}</div>`;
    return;
  }
  $('#clientList').innerHTML = items.map((c) => {
    const n = acc.quotes.filter((x) => x.client.trim().toLowerCase() === c.name.toLowerCase()).length;
    return `
    <div class="card">
      <div class="row between" style="align-items:flex-start;gap:10px;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:14px;overflow-wrap:anywhere;">${esc(c.name)}</div>
          ${c.phone ? `<div class="small">${esc(c.phone)}</div>` : ''}
          ${c.email ? `<div class="small muted" style="overflow-wrap:anywhere;">${esc(c.email)}</div>` : ''}
          ${c.address ? `<div class="small muted" style="overflow-wrap:anywhere;">${esc(c.address)}</div>` : ''}
          ${c.note ? `<div class="small" style="margin-top:3px;white-space:pre-wrap;overflow-wrap:anywhere;">${esc(c.note)}</div>` : ''}
        </div>
        <span class="badge-plan">${n} devis</span>
      </div>
      <div class="row mt8" style="gap:6px;">
        <button type="button" data-action="client-quote" data-id="${esc(c.id)}" class="btn-primary btn-sm pressable">+ Devis</button>
        <button type="button" data-action="client-plan" data-id="${esc(c.id)}" class="btn-secondary btn-sm pressable">RDV</button>
        <button type="button" data-action="client-edit" data-id="${esc(c.id)}" class="btn-secondary btn-sm pressable">Modifier</button>
      </div>
    </div>`;
  }).join('');
}

function openClientForm(id = null) {
  editingClientId = id;
  const c = id ? acc.clients.find((x) => x.id === id) : null;
  setText('clientTitleH', c ? 'Modifier le client' : 'Nouveau client');
  ['name', 'phone', 'email', 'address', 'note'].forEach((k) => { $('#cl-' + k).value = c?.[k] ?? ''; });
  $('#cl-delete').classList.toggle('hidden', !c);
  $('#clientModal').classList.add('open');
  setTimeout(() => $('#cl-name').focus(), 50);
}

function saveClient(ev) {
  ev.preventDefault();
  const data = {};
  ['name', 'phone', 'email', 'address', 'note'].forEach((k) => { data[k] = $('#cl-' + k).value.trim(); });
  if (!data.name) return;
  if (editingClientId) Object.assign(acc.clients.find((x) => x.id === editingClientId), data);
  else acc.clients.push({ id: uid(), ...data });
  persist(); closeModals(); renderClients(); toast('Client enregistré');
}

async function deleteClient() {
  const c = acc.clients.find((x) => x.id === editingClientId);
  if (!c) return;
  $('#clientModal').classList.remove('open');
  if (!(await askConfirm(`Supprimer ${c.name} du carnet ? Ses devis sont conservés.`))) return;
  acc.clients = acc.clients.filter((x) => x.id !== c.id);
  persist(); renderClients(); toast('Client supprimé');
}

async function quoteForClient(id) {
  const c = acc.clients.find((x) => x.id === id);
  if (!c) return;
  if (isUnsaved() && !(await askConfirm("Le devis en cours n'est pas sauvegardé. Le remplacer par un devis pour " + c.name + ' ?'))) return;
  quote = newQuote();
  quote.client = c.name; quote.address = c.address || '';
  fillQuoteForm(); renderLines();
  selectTab('devis'); setStep(1);
  toast('Devis prêt pour ' + c.name);
}

/* ============================== Statistiques ============================== */
function renderStats() {
  if (!acc) return;
  const month = ymd(new Date()).slice(0, 7);
  const inMonth = (q) => ymd(new Date(q.updatedAt)).startsWith(month);
  const sum = (arr) => arr.reduce((s, q) => s + totals(q).ttc, 0);
  const acceptedAll = acc.quotes.filter((q) => q.status === 'accepté');
  const decided = acc.quotes.filter((q) => ['accepté', 'refusé'].includes(q.status)).length;
  const rate = decided ? Math.round((acceptedAll.length / decided) * 100) + ' %' : '—';
  const cells = [
    [acc.quotes.length, 'devis enregistrés'],
    [euro(sum(acceptedAll.filter(inMonth))), 'acceptés ce mois (TTC)'],
    [euro(sum(acc.quotes.filter((q) => q.status === 'envoyé'))), 'en attente de réponse'],
    [rate, "taux d'acceptation"]
  ];
  $('#statsBox').innerHTML = cells.map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span class="tiny muted">${esc(l)}</span></div>`).join('');
}

Object.assign(ACTIONS, {
  'cal-prev': () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderAgenda(); },
  'cal-next': () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderAgenda(); },
  'cal-today': () => { const t = new Date(); calMonth = new Date(t.getFullYear(), t.getMonth(), 1); calSel = ymd(t); renderAgenda(); },
  'cal-day': (el) => { calSel = el.dataset.date; renderAgenda(); },
  'event-new': () => openEventForm(calSel),
  'event-edit': (el) => openEventForm(calSel, {}, el.dataset.id),
  'event-delete': deleteEvent,
  'event-toggle': (el) => { const e = acc.events.find((x) => x.id === el.dataset.id); if (e) { e.done = el.checked; persist(); renderAgenda(); } },
  'plan-quote': (el) => {
    const q = acc.quotes.find((x) => x.id === el.dataset.id);
    if (!q) return;
    selectTab('agenda');
    openEventForm(ymd(new Date()), { title: `Chantier — ${q.client || q.number}`, type: 'chantier', quoteId: q.id });
  },
  'client-new': () => openClientForm(),
  'client-edit': (el) => openClientForm(el.dataset.id),
  'client-delete': deleteClient,
  'client-quote': (el) => quoteForClient(el.dataset.id),
  'client-plan': (el) => {
    const c = acc.clients.find((x) => x.id === el.dataset.id);
    if (!c) return;
    selectTab('agenda');
    openEventForm(calSel, { title: `RDV — ${c.name}`, type: 'rdv' });
  }
});

document.addEventListener('click', (e) => {
  if (e.target.classList?.contains('modal-backdrop')) return closeModals();
  const el = e.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action]) ACTIONS[el.dataset.action](el, e);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModals();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.plan-card[role="button"]')) { e.preventDefault(); e.target.click(); }
});

/* ============================== Câblage des champs ============================== */
$('#authForm').addEventListener('submit', onAuthSubmit);
$('#internalApp').addEventListener('input', (e) => { onQuoteField(e); onToolInput(e); });
$('#quoteLines').addEventListener('input', onLineInput);
$('#historySearch').addEventListener('input', renderHistory);
$('#historyList').addEventListener('change', (e) => {
  const id = e.target.dataset?.statusFor;
  const q = id && acc.quotes.find((x) => x.id === id);
  if (!q) return;
  q.status = e.target.value;
  if (quote.id === id) quote.status = q.status;
  persist(); renderHistory();
});
$('#checklist').addEventListener('change', (e) => {
  if (!e.target.classList.contains('chk')) return;
  acc.checklist[Number(e.target.dataset.i)] = e.target.checked;
  persist(); updateChecklist();
});
$('#companyForm').addEventListener('input', (e) => {
  const k = e.target.id.replace('co-', '');
  acc.company[k] = e.target.value;
  persistSoon();
});
$('#eventForm').addEventListener('submit', saveEvent);
$('#clientForm').addEventListener('submit', saveClient);
$('#clientSearch').addEventListener('input', renderClients);
$('#importFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (f) importData(f);
  e.target.value = '';
});

/* ============================== Démarrage ============================== */
(function boot() {
  applyTheme();

  const params = new URLSearchParams(location.search);
  if (params.get('checkout') === 'success') {
    root.stripeReturn = { plan: params.get('plan'), cycle: params.get('cycle') };
    history.replaceState(null, '', location.pathname);
  }

  renderPlans();
  setAuthMode('login');
  if (root.session && root.accounts[root.session]) enterApp();
  persist();

  if ('serviceWorker' in navigator && import.meta.env?.PROD) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
