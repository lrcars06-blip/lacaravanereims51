// Empreinte bancaire : une seule fonction serveur pour deux usages (limite de 12 fonctions de l'offre Vercel Hobby).
//   /api/empreinte?op=annuler&…  → annulation par le client (api/_annuler.js)
//   /api/empreinte?op=absents&…  → page des absents de Vincent (api/_absents.js)
const annuler = require('./_annuler'), absents = require('./_absents');
module.exports = (req, res) => {
  const op = new URL(req.url, 'http://x').searchParams.get('op');
  if (op === 'annuler') return annuler(req, res);
  if (op === 'absents') return absents(req, res);
  res.statusCode = 404; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end('{"ok":false}');
};
