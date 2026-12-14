// Page privée de Vincent (lien dans le compte rendu de la veille) : réservations avec empreinte d'une soirée,
// bouton « Absent : débiter » par réservation, utilisable une fois la soirée commencée.
//   GET  ?s=<soirée>&k=<jeton>   → liste
//   POST { s, k, id }            → débit de l'empreinte (10 € × personnes) sur la carte enregistrée
const L = require('./_lib');

async function liste(ev) {
  const annules = await L.sheetAnnules().catch(() => new Set());
  return (await L.resasSoiree(ev.id)).filter((c) => c.metadata && c.metadata.empreinte_pm && c.metadata.formule !== 'attente')
    .map((c) => {
      const m = c.metadata;
      return { id: c.id, nom: c.name, tel: m.telephone || c.phone || '', email: c.email || '', personnes: parseInt(m.places, 10) || 0, montant: L.empreinteMontant(m),
        etat: m.rembourse ? 'rembourse' : m.debite ? 'debite' : (m.annule || annules.has(c.id)) ? 'annule' : m.debit_echec ? 'echec' : 'ok', detail: m.debit_echec || '' };
    }).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

module.exports = async (req, res) => {
  const get = req.method === 'GET' ? new URL(req.url, 'http://x').searchParams : null;
  const b = get ? { s: get.get('s'), k: get.get('k') } : await L.readJson(req);
  const ev = L.soiree(L.clean(b.s, 120));
  if (!ev || !L.jetonOk('absents', ev.id, b.k)) return L.json(res, 404, { ok: false, error: 'lien' });
  const ouvert = new Date() >= L.debutSoiree(ev);
  try {
    if (get) return L.json(res, 200, { ok: true, titre: ev.titre, date: ev.date, ouvert, ouverture: L.dateHeureFr(L.debutSoiree(ev)), lignes: await liste(ev) });
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return L.json(res, 405, { ok: false }); }
    if (!ouvert) return L.json(res, 409, { ok: false, error: 'trop_tot' });
    const cus = await L.stripe('GET', '/customers/' + L.clean(b.id, 60));
    const m = cus.metadata || {};
    if (m.event_id !== ev.id || m.kind !== 'resa' || !m.empreinte_pm) return L.json(res, 404, { ok: false, error: 'resa' });
    // Rembourser un débit (client qui appelle avec une bonne raison) : remboursement total, immédiat, client prévenu.
    if (b.action === 'rembourser') {
      if (!m.debite) return L.json(res, 409, { ok: false, error: 'pas_debite' });
      if (m.rembourse) return L.json(res, 200, { ok: true, deja: true });
      await L.stripe('POST', '/refunds', { payment_intent: m.debite, metadata: { type: 'absence', resa: cus.id } });
      await L.stripe('POST', '/customers/' + cus.id, { metadata: { rembourse: new Date().toISOString() } });
      await L.sendMail({ to: cus.email, replyTo: L.env('RESERVATION_EMAIL'), subject: 'Remboursement de votre empreinte : La Caravane',
        html: L.mailHtml({ titre: 'Vous êtes remboursé(e)', intro: `Bonjour ${L.esc((cus.name || '').split(' ')[0])}, le montant débité pour la soirée « ${L.esc(ev.titre)} » vous a été remboursé. Il apparaîtra sur votre compte sous 5 à 10 jours selon votre banque.`,
          lignes: [['Soirée', ev.titre], ['Date', L.dateFr(ev.date)], ['Montant remboursé', L.euro(L.empreinteMontant(m))]], fin: 'À bientôt à La Caravane !' }) });
      return L.json(res, 200, { ok: true, rembourse: true });
    }
    if (m.debite) return L.json(res, 200, { ok: true, deja: true });
    if (m.annule || (await L.sheetAnnules().catch(() => new Set())).has(cus.id)) return L.json(res, 409, { ok: false, error: 'annule' });
    const montant = L.empreinteMontant(m);
    try {
      const pi = await L.stripe('POST', '/payment_intents', { amount: montant * 100, currency: 'eur', customer: cus.id, payment_method: m.empreinte_pm,
        off_session: 'true', confirm: 'true', description: `Absence non prévenue : ${ev.titre} (${ev.date}), ${m.places} pers.`,
        metadata: { type: 'absence', resa: cus.id, event_id: ev.id } });
      if (pi.status !== 'succeeded') throw Object.assign(new Error(pi.status), { stripe: { error: { code: pi.status } } });
      await L.stripe('POST', '/customers/' + cus.id, { metadata: { debite: pi.id, debit_echec: '' } });
      await L.sendMail({ to: cus.email, replyTo: L.env('RESERVATION_EMAIL'), subject: 'Absence non prévenue : La Caravane',
        html: L.mailHtml({ titre: 'Empreinte bancaire débitée', intro: `Bonjour ${L.esc((cus.name || '').split(' ')[0])}, vous aviez réservé pour la soirée « ${L.esc(ev.titre)} » mais vous n'êtes pas venu(e), sans annulation dans les ${L.ANNUL_H} h précédentes. Comme indiqué lors de votre réservation, l'empreinte bancaire a été débitée.`,
          lignes: [['Soirée', ev.titre], ['Date', L.dateFr(ev.date)], ['Personnes', String(m.places)], ['Montant débité', L.euro(montant)]], fin: 'Une erreur ? Répondez simplement à cet e-mail ou appelez-nous au 03 26 07 59 10.' }) });
      return L.json(res, 200, { ok: true, montant });
    } catch (e) {
      const code = (e.stripe && e.stripe.error && (e.stripe.error.decline_code || e.stripe.error.code)) || 'erreur';
      await L.stripe('POST', '/customers/' + cus.id, { metadata: { debit_echec: code } }).catch(() => {});
      return L.json(res, 402, { ok: false, error: 'refuse', code });
    }
  } catch (e) {
    console.error('absents', e.message);
    return L.json(res, 502, { ok: false });
  }
};
