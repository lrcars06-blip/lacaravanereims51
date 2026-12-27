// Génère api/_agenda.js (flux de l'agenda) à partir de EVENTS dans index.html. Lancé par deploy.sh à chaque mise en ligne.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const m = html.match(/var EVENTS = (\[[\s\S]*?\n  \]);/);
if (!m) throw new Error('EVENTS introuvable dans index.html');
const ev = new Function('return ' + m[1])();
const out = ev.filter((e) => !e.cache).map((e) => ({
  id: e.id, titre: e.titre, date: e.date, horaires: e.heure, type: e.type, description: e.texte,
  prix: e.gratuit ? 0 : e.prix, prixTexte: e.prixTexte || '', infos: e.infos || [], affiche: e.affiche,
  complet: !!e.complet && !e.listeAttente,
}));
fs.writeFileSync(path.join(__dirname, 'api/_agenda.js'), "// Fichier généré par agenda-build.js à partir de index.html : ne pas modifier à la main.\nmodule.exports = " + JSON.stringify(out, null, 2) + ';\n');
console.log(out.length + ' soirées dans le flux');
