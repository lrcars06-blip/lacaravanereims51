// Demandes sans paiement en ligne : pass soirée, soirée repas réglée sur place (avec empreinte bancaire), liste d'attente, privatisation, Convivialité.
// Envoie la demande à La Caravane et un accusé de réception au client.
const L = require('./_lib');
// Fermetures exceptionnelles au public (même liste que FERMETURES dans index.html).
const FERMETURES = ['2026-11-06'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return L.json(res, 405, { ok: false }); }
  const b = await L.readJson(req);
  if (b.botcheck) return L.json(res, 200, { ok: true }); // piège à robots : ignoré en silence

  const email = L.clean(b.email, 200), nom = L.clean(b.nom, 120), tel = L.clean(b.telephone, 40);
  const subject = L.clean(b.subject, 200) || 'Demande de réservation';
  const message = L.clean(b.message, 5000);
  if (!nom || !L.isEmail(email) || tel.replace(/\D/g, '').length < 9 || !message) return L.json(res, 400, { ok: false, error: 'champs' });
  if (!L.env('RESEND_API_KEY') || !L.env('RESERVATION_EMAIL')) return L.json(res, 500, { ok: false, error: 'configuration' });
  // Fermé au public du lundi au jeudi : seule la privatisation est possible ces jours-là (sauf soirée de l'agenda).
  const jour = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? new Date(b.date + 'T12:00:00').getDay() : -1;
  if (L.clean(b.formule, 20) === 'conviv' && jour >= 1 && jour <= 4 && !L.SOIREES.some((s) => s.date === b.date)) return L.json(res, 400, { ok: false, error: 'ferme' });
  if (L.clean(b.formule, 20) === 'conviv' && FERMETURES.includes(b.date)) return L.json(res, 400, { ok: false, error: 'ferme' });

  // Soirée complète sans liste d'attente : aucune inscription acceptée.
  const evAsk = ['pass', 'soiree'].includes(L.clean(b.formule, 20)) ? L.soiree(L.clean(b.soiree, 120)) : null;
  // Réservations pas encore ouvertes pour cette soirée (champ « ouverture »).
  const aujourdhui = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  if (evAsk && evAsk.ouverture && aujourdhui < evAsk.ouverture) return L.json(res, 409, { ok: false, error: 'pas_ouvert' });
  // Soirée choisie et date envoyée doivent correspondre (sinon la réservation partirait sur la mauvaise soirée).
  if (evAsk && b.date && b.date !== evAsk.date) return L.json(res, 400, { ok: false, error: 'date_soiree' });
  if (b.attente && evAsk && evAsk.attente === false) return L.json(res, 409, { ok: false, error: 'complet', restant: 0 });
  // Places : pass et soirée repas « sur place » limités à la capacité (réservations déjà prises + inscrites dans le Sheet).
  const fAsk = L.clean(b.formule, 20), nAsk = parseInt(b.invites, 10) || 0;
  const surPlaceAsk = fAsk === 'soiree' && evAsk && evAsk.surPlace;
  if (evAsk && !b.attente && (fAsk === 'pass' || surPlaceAsk) && !evAsk.gratuit) {
    if (evAsk.complet) return L.json(res, 409, { ok: false, error: 'complet', restant: 0 });
    const counts = await L.sheetCounts();
    if (counts) {
      const restant = Math.max(0, Math.min(evAsk.places || 160, L.SOIREE_MAX) - (evAsk.reservees || 0) - (counts[evAsk.id] || 0));
      if (nAsk > restant) return L.json(res, 409, { ok: false, error: 'complet', restant });
    }
  }

  // Case « prises de vue » obligatoire pour toute réservation de soirée (pass, repas sur place, liste d'attente).
  if (evAsk && b.photos !== true) return L.json(res, 400, { ok: false, error: 'photos' });
  const photosOk = evAsk ? new Date().toISOString() : '';
  const ev = evAsk;
  const f = fAsk, attente = !!b.attente, n = L.clean(b.invites, 4), prenom = nom.split(' ')[0];
  // Privatisation / Convivialité : impossible un jour de soirée de l'agenda (la salle est prise).
  if ((f === 'exclu' || f === 'conviv') && L.SOIREES.some((s) => s.date === b.date)) return L.json(res, 409, { ok: false, error: 'date_agenda' });
  if (f === 'exclu' && nAsk && nAsk < 20) return L.json(res, 400, { ok: false, error: 'petit_groupe' });

  // 0. Pass et repas réglés sur place : empreinte bancaire obligatoire (10 € / personne, débitée seulement en cas d'absence).
  //    La réservation n'est confirmée (Sheet + e-mails) qu'une fois la carte enregistrée, par le webhook Stripe.
  if (ev && !attente && (f === 'pass' || (f === 'soiree' && ev.surPlace)) && L.env('STRIPE_SECRET_KEY')) {
    const nPers = parseInt(n, 10) || 0;
    if (nPers < 1 || nPers > 40) return L.json(res, 400, { ok: false, error: 'places' });
    const meta = { event_id: ev.id, event_date: ev.date, formule: f === 'soiree' ? 'surplace' : 'pass', places: String(nPers), telephone: tel,
      occasion: L.clean(b.occasion, 80), plateaux: L.clean(b.plateaux, 400), precisions: L.clean(b.precisions, 450), photos_ok: photosOk };
    try {
      const md = { kind: 'resa_carte' }; for (const [k, v] of Object.entries(meta)) if (v) md[k] = String(v).slice(0, 490);
      const cus = await L.stripe('POST', '/customers', { name: nom, email, phone: tel, description: `Réservation ${meta.formule} ${ev.id} (carte en attente)`, metadata: md });
      const site = L.siteUrl(req), montant = L.euro(L.empreinteMontant(meta));
      const q = new URLSearchParams({ type: f === 'soiree' ? 'place' : 'pass', prenom: nom.split(' ')[0], soiree: ev.titre, date: ev.date, n: String(nPers), prix: String(ev.prix), empreinte: String(L.empreinteMontant(meta)) });
      if (ev.gratuit) q.set('gratuit', '1');
      const session = await L.stripe('POST', '/checkout/sessions', {
        mode: 'setup', locale: 'fr', customer: cus.id, payment_method_types: { 0: 'card' },
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
        metadata: { type: 'empreinte', resa: cus.id, event_id: ev.id },
        setup_intent_data: { metadata: { type: 'empreinte', resa: cus.id, event_id: ev.id }, description: `Empreinte ${montant} : ${ev.titre} (${ev.date}), ${nPers} pers.` },
        custom_text: { submit: { message: `Aucun débit aujourd'hui. ${montant} (${L.EMPREINTE_PP} € par personne) ne seront prélevés qu'en cas d'absence sans annulation. Annulation gratuite jusqu'à ${L.ANNUL_H} h avant la soirée.` } },
        success_url: `${site}/merci.html?${q.toString()}`,
        cancel_url: `${site}/#agenda`,
      });
      return L.json(res, 200, { ok: true, url: session.url });
    } catch (e) {
      console.error('empreinte', e.message);
      return L.json(res, 502, { ok: false, error: 'empreinte' });
    }
  }

  // 1. Réservation de soirée : inscrite dans le Google Sheet EN PREMIER (avant tout e-mail), avec relances.
  const resaSoiree = !!(ev && (attente || f === 'pass' || (f === 'soiree' && ev.surPlace)));
  let dansSheet = true;
  if (resaSoiree) {
    const meta = { event_id: ev.id, event_date: ev.date, formule: attente ? 'attente' : f === 'soiree' ? 'surplace' : 'pass', places: n,
      telephone: tel, occasion: L.clean(b.occasion, 80), plateaux: L.clean(b.plateaux, 400), precisions: L.clean(b.precisions, 450), photos_ok: photosOk };
    let client = null;
    try { client = await L.enregistrerResa(meta, { nom, email, telephone: tel }); } catch (e) { console.error('enregistrement resa', e.message); }
    const ref = 'web_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const j = await L.sheetPost(L.ligneResa({ name: nom, email, phone: tel, ref, ...(client || {}), metadata: { ...meta, ...((client && client.metadata) || {}) } }));
    dansSheet = !L.env('SHEET_SECRET') || !!(j && j.ok);
  }

  // 2. La demande, pour La Caravane (répondre = écrire au client). Si le Sheet n'a pas répondu, l'objet le signale.
  const interne = await L.sendMail({ to: L.env('RESERVATION_EMAIL'), subject: (dansSheet ? '' : '⚠️ À AJOUTER AU SHEET : ') + subject, text: message + (photosOk ? `\n\n---\nPrises de vue : case cochée par le client le ${L.photoLigne({ photos_ok: photosOk })[1].replace('Information acceptée le ', '')}.\n« ${L.PHOTO_TXT} »` : ''), replyTo: email });
  if (!interne.ok && !resaSoiree) return L.json(res, 502, { ok: false });

  // 3. Accusé de réception au client (nécessite un domaine vérifié dans Resend)
  let titre, intro, fin, lignes = [];
  if (attente && ev) {
    titre = 'Vous êtes sur la liste d\'attente';
    intro = `Bonjour ${L.esc(prenom)}, votre demande est bien inscrite sur la liste d'attente. Nous vous appelons pour confirmer votre place.`;
    lignes = [['Soirée', ev.titre], ['Date', L.dateFr(ev.date)], ['Personnes', n]];
  } else if (f === 'soiree' && ev && ev.surPlace) {
    titre = 'Votre place est réservée';
    intro = `Bonjour ${L.esc(prenom)}, c'est noté, on vous attend !`;
    lignes = [['Soirée', ev.titre], ['Date', `${L.dateFr(ev.date)}, ${ev.heure}`], ['Places', `${n} × ${L.euro(ev.prix)}, à régler sur place`]];
    fin = 'Aucun paiement en ligne : tout se règle sur place, le soir même.';
  } else if (f === 'pass' && ev) {
    titre = ev.gratuit ? 'Votre table est réservée' : 'Votre pass est réservé';
    intro = `Bonjour ${L.esc(prenom)}, c'est noté, on vous attend !`;
    lignes = [['Soirée', ev.titre], ['Date', `${L.dateFr(ev.date)}, ${ev.heure}`], ev.gratuit ? ['Personnes', `${n}, entrée gratuite`] : ['Pass', `${n} × ${L.euro(ev.prix)}, à régler sur place`]];
    fin = ev.gratuit ? 'Entrée gratuite, les consommations se règlent sur place.' : 'Le pass comprend l\'entrée et une consommation.';
  } else {
    titre = 'Nous avons bien reçu votre demande';
    intro = `Bonjour ${L.esc(prenom)}, merci pour votre demande. Nous revenons vers vous très vite pour confirmer la date.`;
    lignes = [['Date souhaitée', b.date ? L.dateFr(L.clean(b.date, 10)) : 'à définir'], ['Personnes', n], ['Formule', f === 'conviv' ? 'Convivialité' : 'Privatisation']];
  }
  if (b.plateaux) lignes.push(['Plateaux', L.clean(b.plateaux, 400)]);
  if (photosOk) lignes.push(L.photoLigne({ photos_ok: photosOk }));
  await L.sendMail({ to: email, subject: titre + ' : La Caravane', replyTo: L.env('RESERVATION_EMAIL'), html: L.mailHtml({ titre, intro, lignes, fin, bloc: ev && !attente && (f === 'pass' || (f === 'soiree' && ev.surPlace)) ? L.INFOS_SECURITE : '' }) });

  return L.json(res, 200, { ok: true });
};
