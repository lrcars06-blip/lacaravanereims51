// Annulation d'une réservation avec empreinte bancaire, par le client (lien privé de son e-mail de confirmation).
//   GET  ?r=<client Stripe>&t=<jeton>  → infos de la réservation et date limite
//   POST { r, t }                       → annule si la date limite (48 h avant la soirée) n'est pas passée
// Effets : carte détachée (plus aucun débit possible), statut « annulé » dans le Sheet (place libérée), e-mails client et La Caravane.
const L = require('./_lib');

module.exports = async (req, res) => {
  const get = req.method === 'GET' ? new URL(req.url, 'http://x').searchParams : null;
  const b = get ? { r: get.get('r'), t: get.get('t') } : await L.readJson(req);
  const id = L.clean(b.r, 60);
  if (!id || !L.jetonOk('annuler', id, b.t)) return L.json(res, 404, { ok: false, error: 'lien' });
  let cus;
  try { cus = await L.stripe('GET', '/customers/' + id); } catch { return L.json(res, 404, { ok: false, error: 'lien' }); }
  const m = cus.metadata || {}, ev = L.soiree(m.event_id);
  if (!ev || m.kind !== 'resa') return L.json(res, 404, { ok: false, error: 'lien' });
  const limite = L.limiteAnnulation(ev), n = parseInt(m.places, 10) || 0;
  const infos = { ok: true, titre: ev.titre, date: ev.date, heure: ev.heure, personnes: n, nom: cus.name, empreinte: L.empreinteMontant(m),
    limite: L.dateHeureFr(limite), annulee: !!m.annule, debitee: !!m.debite, possible: !m.annule && !m.debite && new Date() < limite };
  if (get) return L.json(res, 200, infos);
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return L.json(res, 405, { ok: false }); }
  if (m.annule) return L.json(res, 200, { ...infos, deja: true });
  if (!infos.possible) return L.json(res, 409, { ...infos, error: 'trop_tard' });

  try {
    if (m.empreinte_pm) await L.stripe('POST', `/payment_methods/${m.empreinte_pm}/detach`, {}).catch((e) => console.error('detach', e.message));
    await L.stripe('POST', '/customers/' + id, { metadata: { annule: new Date().toISOString() } });
  } catch (e) { console.error('annulation', e.message); return L.json(res, 502, { ok: false }); }
  const j = await L.sheetPost({ action: 'rembourse', ref: id, total: true, montant: '' });
  const dansSheet = !L.env('SHEET_SECRET') || !!(j && j.lignes);
  const lignes = [['Soirée', ev.titre], ['Date', `${L.dateFr(ev.date)}, ${ev.heure}`], ['Personnes', String(n)]];
  await Promise.all([
    L.sendMail({ to: L.env('RESERVATION_EMAIL'), replyTo: cus.email || undefined,
      subject: `${dansSheet ? '' : '⚠️ À ANNULER DANS LE SHEET : '}Annulation : ${ev.titre}, ${L.dateFr(ev.date)} (${cus.name}, ${n} pers.)`,
      html: L.mailHtml({ titre: 'Réservation annulée par le client', intro: `Annulée dans les délais (avant le ${L.esc(L.dateHeureFr(limite))}) : ${n} place${n > 1 ? 's' : ''} libérée${n > 1 ? 's' : ''}, aucune empreinte ne sera débitée.${dansSheet ? ' La ligne est passée en « annulé » dans le Sheet (mention « Remboursé » automatique, aucun argent n\'avait été pris).' : ''}`,
        lignes: [...lignes, ['Nom', cus.name], ['Téléphone', m.telephone || cus.phone], ['E-mail', cus.email]] }) }),
    L.sendMail({ to: cus.email, replyTo: L.env('RESERVATION_EMAIL'), subject: 'Votre réservation est annulée : La Caravane',
      html: L.mailHtml({ titre: 'Réservation annulée', intro: `Bonjour ${L.esc((cus.name || '').split(' ')[0])}, votre réservation est bien annulée. Merci de nous avoir prévenus : aucun montant ne sera débité et votre carte n'est plus enregistrée.`, lignes, fin: 'Au plaisir de vous accueillir à une prochaine soirée !' }) }),
  ]);
  return L.json(res, 200, { ...infos, annulee: true, possible: false });
};
