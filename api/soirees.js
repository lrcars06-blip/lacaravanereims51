// Liste publique des soirées de l'agenda, lue chaque jour par le Google Sheet (fonction majSoirees du script).
// places = places encore réservables en ligne (capacité moins les réservations prises hors site), ou la capacité si la soirée est complète.
const { SOIREES, capEnLigne } = require('./_lib');
// ?agenda=1 : flux complet des soirées à venir pour l'application (textes, horaires, prix, affiches), lisible depuis un autre site.
const AGENDA = require('./_agenda');
const SITE = 'https://lacaravanereims.com';
module.exports = (req, res) => {
  if (new URL(req.url, SITE).searchParams.has('agenda')) {
    const jour = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ soirees: AGENDA.filter((s) => s.date >= jour).sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((s) => ({ ...s, affiche: `${SITE}/${s.affiche}`, reservation: `${SITE}/#agenda` })) }));
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ soirees: SOIREES.filter((s) => !s.cache).map((s) => ({ id: s.id, titre: s.titre, date: s.date, places: capEnLigne(s) })) }));
};
