// Choix des plats du Réveillon : page privée menu.html?k=<clé> (même clé que le lien d'acompte du Réveillon, api/_acomptes.js).
// Le client indique son nom de réservation, son téléphone et le nombre de plats par choix pour sa table.
// Chaque réponse : e-mail à La Caravane (avec le décompte total à jour pour le traiteur) + copie au client s'il donne son e-mail.
// Les réponses sont gardées dans Stripe (clients, metadata kind = « menu ») ; une nouvelle réponse avec le même téléphone remplace l'ancienne.
//   GET  ?k=…   → infos de la soirée et des plats
//   POST { k, nom, telephone, email, cabillaud, magret, enfants, precisions }
const L = require('./_lib');

const EVENT = 'reveillon-2026-12-31';
const PLATS = [
  { id: 'cabillaud', nom: 'Dos de cabillaud' },
  { id: 'magret', nom: 'Demi-magret de canard' },
];
const ENFANT = { id: 'enfants', nom: 'Menu enfant' };
const telNorm = (t) => String(t || '').replace(/\D/g, '').replace(/^33/, '0');
const n = (v) => Math.max(0, Math.min(60, parseInt(v, 10) || 0));

async function reponses() {
  const out = []; let page;
  do {
    const r = await L.stripe('GET', '/customers/search', { query: `metadata['kind']:'menu' AND metadata['event_id']:'${EVENT}'`, limit: 100, page });
    out.push(...r.data);
    page = r.has_more ? r.next_page : undefined;
  } while (page);
  // Une seule réponse par téléphone : la plus récente.
  const parTel = new Map();
  for (const c of out.sort((a, b) => a.created - b.created)) parTel.set(c.metadata.tel_norm || c.id, c);
  return [...parTel.values()];
}

function decompte(liste) {
  const t = { tables: liste.length, cabillaud: 0, magret: 0, enfants: 0 };
  for (const m of liste) { t.cabillaud += n(m.cabillaud); t.magret += n(m.magret); t.enfants += n(m.enfants); }
  t.personnes = t.cabillaud + t.magret + t.enfants;
  return t;
}

module.exports = async (req, res) => {
  const get = req.method === 'GET' ? new URL(req.url, 'http://x').searchParams : null;
  const b = get ? { k: get.get('k') } : await L.readJson(req);
  const ev = L.soiree(EVENT);
  if (!ev || !L.lienAcompte(EVENT, b.k)) return L.json(res, 404, { ok: false, error: 'lien' });
  if (new Date(ev.date + 'T18:00:00') < new Date()) return L.json(res, 410, { ok: false, error: 'passee' });
  if (get) return L.json(res, 200, { ok: true, titre: ev.titre, date: ev.date, heure: ev.heure, plats: PLATS, enfant: ENFANT });
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return L.json(res, 405, { ok: false }); }
  if (b.botcheck) return L.json(res, 400, { ok: false });

  const nom = L.clean(b.nom, 80), tel = L.clean(b.telephone, 30), email = L.clean(b.email, 200).toLowerCase(), precisions = L.clean(b.precisions, 400);
  const choix = { cabillaud: n(b.cabillaud), magret: n(b.magret), enfants: n(b.enfants) };
  const personnes = choix.cabillaud + choix.magret + choix.enfants;
  if (!nom) return L.json(res, 400, { ok: false, error: 'nom' });
  if (telNorm(tel).length < 9) return L.json(res, 400, { ok: false, error: 'telephone' });
  if (email && !L.isEmail(email)) return L.json(res, 400, { ok: false, error: 'email' });
  if (!personnes) return L.json(res, 400, { ok: false, error: 'plats' });
  if (!L.env('RESERVATION_EMAIL')) return L.json(res, 500, { ok: false, error: 'configuration' });

  const meta = { kind: 'menu', event_id: EVENT, tel_norm: telNorm(tel), telephone: tel, personnes: String(personnes),
    cabillaud: String(choix.cabillaud), magret: String(choix.magret), enfants: String(choix.enfants), precisions };
  let total = null, remplace = false;
  try {
    const avant = await reponses();
    remplace = avant.some((c) => c.metadata.tel_norm === meta.tel_norm);
    const autres = avant.filter((c) => c.metadata.tel_norm !== meta.tel_norm).map((c) => c.metadata);
    total = decompte([...autres, meta]);
    const cust = { name: nom, phone: tel, description: `Menu Réveillon : ${nom}`, metadata: {} };
    if (email) cust.email = email;
    for (const [k, v] of Object.entries(meta)) if (v !== '') cust.metadata[k] = v;
    await L.stripe('POST', '/customers', cust);
  } catch (e) { console.error('menu stockage', e.message); }

  const detail = [
    ['Nom de réservation', nom], ['Téléphone', tel], email ? ['E-mail', email] : null,
    ['Personnes à table', String(personnes)],
    ...PLATS.map((p) => [p.nom, String(choix[p.id])]),
    choix.enfants ? [ENFANT.nom, String(choix.enfants)] : null,
    precisions ? ['Précisions', precisions] : null,
  ];
  const bloc = total ? `<div style="margin:0 0 18px;padding:14px 16px;border-radius:12px;background:#FFF1C9;border:1.5px solid #FFC83D;color:#1D1338;font-size:15px;line-height:1.7">
<b>Décompte pour le traiteur (${total.tables} table${total.tables > 1 ? 's ont' : ' a'} répondu, ${total.personnes} personne${total.personnes > 1 ? 's' : ''})</b><br>
${PLATS.map((p) => `${L.esc(p.nom)} : <b>${total[p.id]}</b>`).join('<br>')}<br>${L.esc(ENFANT.nom)} : <b>${total.enfants}</b></div>` : '';

  const r = await L.sendMail({
    to: L.env('RESERVATION_EMAIL'),
    replyTo: email || undefined,
    subject: `Menu Réveillon : ${nom}, ${personnes} pers. (${choix.cabillaud} cabillaud, ${choix.magret} magret${choix.enfants ? `, ${choix.enfants} enfant${choix.enfants > 1 ? 's' : ''}` : ''})${remplace ? ' [MODIFICATION]' : ''}`,
    html: L.mailHtml({ titre: remplace ? 'Choix des plats modifié' : 'Choix des plats reçu', intro: `Réveillon du ${L.esc(L.dateFr(ev.date))}.${remplace ? ' Cette réponse remplace la précédente envoyée avec le même téléphone.' : ''}`, lignes: detail, bloc }),
  });
  if (!r.ok) return L.json(res, 502, { ok: false, error: 'envoi' });

  if (email) {
    await L.sendMail({
      to: email,
      subject: 'Votre choix de plats pour le Réveillon, La Caravane',
      html: L.mailHtml({ titre: 'Merci, votre choix est bien enregistré', intro: `Voici le récapitulatif de votre table pour le Réveillon du ${L.esc(L.dateFr(ev.date))}. Pour le modifier, renvoyez le formulaire avec le même téléphone ou appelez-nous.`, lignes: detail.filter((l) => !l || l[0] !== 'E-mail') }),
    }).catch(() => {});
  }
  return L.json(res, 200, { ok: true, personnes, remplace });
};
