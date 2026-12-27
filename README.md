# La Caravane, Bétheny : site et réservations

## Contenu
- index.html : le site (photos et affiches à côté)
- mentions-legales.html, confidentialite.html, cgv.html : pages légales (aussi intégrées en fenêtre dans index.html)
- merci.html : page de remerciement (acompte payé, pass, liste d'attente, demande)
- api/checkout.js : crée le paiement Stripe de l'acompte de 30 % (soirées repas), refuse au-delà des places restantes
- api/stripe-webhook.js : acompte payé → e-mail de confirmation au client + alerte à La Caravane
- api/reserver.js : pass soirée, liste d'attente, privatisation, Convivialité → e-mail à La Caravane + accusé au client
- api/places.js : places déjà payées, pour la jauge des soirées
- api/session.js : récapitulatif affiché sur merci.html
- api/rappels.js : e-mail de rappel la veille de la soirée (tous les jours à 10h, via vercel.json)
- api/compte-rendu.js : la veille de chaque soirée vers 17h-18h, liste complète des réservations (site + lignes ajoutées à la main dans le Sheet) (nom, e-mail, téléphone, personnes, observations, case Vu) envoyée à RESERVATION_EMAIL
- api/version.js : commit en ligne, utilisé par deploy.sh
- api/_soirees.js : prix et capacité des soirées côté paiement (généré depuis index.html)

## Suivi des réservations : Google Sheet « Réservations La Caravane »
- Compte Google de La Caravane. Script : `sheet/apps-script.gs` (copie de référence de Extensions > Apps Script).
- Chaque pass, liste d'attente et acompte payé y est inscrit automatiquement (réf Stripe en colonne I).
- Onglet `Par soirée` (premier onglet) : choisir une soirée dans la case jaune → chiffres clés et liste de ses réservations ; case « Afficher aussi les annulées ». Mise en forme : fonction `miseEnForme` du script (relançable).
- Onglet `Soirees` : capacité, réservées (statut « confirmé ») et restantes, par soirée (ajoutée automatiquement).
- Remboursement total dans Stripe : la ligne passe automatiquement en « annulé » (webhook charge.refunded) ; remboursement partiel : noté dans la colonne Paiement, la ligne reste confirmée.
- Annuler : passer le Statut à « annulé » (ne pas supprimer la ligne). La place se libère sur le site (jauge et paiement),
  la réservation sort du compte rendu et du rappel. Un acompte annulé se rembourse à part dans Stripe.
- Réservation prise par téléphone : ajouter une ligne à la main (Soirée = id de la soirée, Statut = confirmé), elle compte dans la jauge.
- Rattrapage automatique chaque matin (tâche des rappels) : les réservations Stripe des soirées à venir absentes du Sheet y sont ajoutées.
- Variable Vercel `SHEET_SECRET` = propriété SECRET du script (Apps Script > Paramètres du projet). Sans elle, le site fonctionne sur Stripe seul.

## Acompte des clients ayant réservé par téléphone (soirées complètes)
Lien privé par soirée, à envoyer par La Caravane à ses clients : `acompte.html?s=<id soirée>&k=<clé>` (clés dans `api/_acomptes.js`).
Le client saisit nom, e-mail, téléphone, adultes et enfants, puis paie 30 %. Plafond : la capacité de la soirée (160) sur l'ensemble des
lignes « confirmé » du Sheet ; au-delà, le paiement est refusé. Pour ces soirées, ne pas ajouter les réservations téléphoniques à la main
dans le Sheet (chaque client s'y inscrit en payant), sinon elles compteraient deux fois.
Même circuit que le site : facture d'acompte, e-mails, ligne dans le Sheet, rappel la veille, compte rendu.
Pour désactiver un lien : supprimer sa ligne dans `api/_acomptes.js`. Pour une nouvelle soirée : ajouter une ligne avec une nouvelle clé.

## Deux parcours séparés sur le site
- **Réserver une soirée** (boutons jaunes, cartes de l'agenda) : fenêtre simple. Soirée, nombre de personnes, prénom, nom, téléphone, e-mail.
  La réservation est inscrite dans le Google Sheet AVANT l'envoi des e-mails (3 essais). Si le Sheet ne répond pas,
  l'e-mail reçu par La Caravane commence par « ⚠️ À AJOUTER AU SHEET ».
- **Privatiser la salle** (section #reserver) : mariage, anniversaire, EVJF/EVG, entreprise. À partir de 20 personnes,
  jamais un jour de soirée de l'agenda (refusé sur le site et sur le serveur). Demande par e-mail uniquement, pas dans le Sheet.

## Jours d'ouverture
Ouvert au public du vendredi au dimanche. Du lundi au jeudi : privatisation uniquement (formule Convivialité refusée ces jours-là, sauf soirée de l'agenda), côté formulaire (index.html, fermePublic) et côté serveur (api/reserver.js).

## Solde payé en ligne (Réveillon)
Lien privé : `solde.html?s=<id soirée>&k=<clé>` (même clé que l'acompte, champ `solde` dans `api/_acomptes.js`).
Le client saisit l'e-mail de son acompte → solde exact (total − acompte, enfants compris) → paiement Stripe + facture de solde.
Webhook : acompte marqué `solde_paye`, mention « Soldé en ligne » dans le Sheet, e-mails client et La Caravane. Rappel et compte rendu indiquent « réglé ».

## Empreinte bancaire (pass et repas réglés sur place)
- À la réservation : fenêtre d'explication, puis enregistrement de la carte sur Stripe (Checkout mode « setup »). Aucun débit.
  Client Stripe créé en `kind=resa_carte`, passé en `kind=resa` par le webhook quand la carte est enregistrée → Sheet + e-mails.
- 10 € par personne (`EMPREINTE_PP` dans api/_lib.js et index.html), débités seulement en cas d'absence.
- Annulation client gratuite jusqu'à 48 h avant 19h le jour de la soirée (`ANNUL_H`) : lien `annuler.html` dans l'e-mail de confirmation
  → carte détachée, ligne « annulé » dans le Sheet (mention « Remboursé » ajoutée par le script, aucun argent n'avait été pris).
- Absents : lien `absents.html?s=<soirée>&k=<jeton>` dans le compte rendu de la veille. Boutons actifs dès 19h le jour de la soirée,
  double confirmation, débit hors session ; refus de la banque affiché (le client doit alors être contacté).
- Liste d'attente, privatisation, Convivialité et soirées avec acompte : inchangées (pas d'empreinte).
- Serveur : api/empreinte.js (?op=annuler | ?op=absents) → api/_annuler.js, api/_absents.js (limite Vercel Hobby : 12 fonctions).
- Jetons des liens privés : HMAC de CRON_SECRET (changer CRON_SECRET invalide tous les liens envoyés).

## Choix des plats du Réveillon
Lien à envoyer par SMS : `https://lacaravanereims.com/menu?k=<clé du Réveillon>` (clé de `api/_acomptes.js`).
Le client indique nom de réservation, téléphone, nombre de dos de cabillaud / demi-magrets (total = personnes), précisions.
Chaque réponse : e-mail à RESERVATION_EMAIL avec le décompte total à jour pour le traiteur, copie au client s'il donne son e-mail.
Réponses gardées dans Stripe (clients `kind=menu`) ; une réponse avec le même téléphone remplace la précédente (« [MODIFICATION] » dans l'objet).
Plats modifiables dans `api/menu.js` (PLATS).

## Factures d'acompte
Stripe génère une facture (préfixe CARAV) pour chaque acompte payé et l'envoie au client avec son reçu
(`invoice_creation` dans api/checkout.js ; e-mails « Paiements réussis » activés dans Stripe).

## Déployer une modification
`./deploy.sh "message"` : vérifie les images et les fonctions, commit, push sur `main`, puis attend que lacaravanereims.com serve ce commit (route `/api/version`) (Vercel déploie automatiquement chaque push sur `main`).

## Mise en ligne (Vercel)
1. Pousser ce dossier sur GitHub, puis Vercel > Add New Project > importer le dépôt (Framework : Other, pas de build).
2. Settings > Environment Variables : renseigner les variables de .env.example, puis Redeploy.
3. Stripe > Développeurs > Webhooks > Ajouter un endpoint :
   URL https://VOTRE-SITE/api/stripe-webhook, événement checkout.session.completed.
   Copier la « clé secrète de signature » (whsec_...) dans STRIPE_WEBHOOK_SECRET, puis Redeploy.
4. Resend : tant qu'aucun domaine n'est vérifié, Resend n'envoie qu'à l'adresse du compte Resend.
   Les e-mails aux clients (confirmation, rappel) ne partent qu'après vérification d'un domaine (Resend > Domains).

## Tester (mode test Stripe)
Réserver une soirée repas avec la carte 4242 4242 4242 4242, date future, CVC quelconque.
Vérifier : retour sur merci.html, e-mails reçus, paiement visible dans Stripe, jauge qui baisse.

## Application de Vincent
- Bouton de l'accueil → `/appli`, redirigé vers l'application (adresse modifiable dans `vercel.json`, `redirects`).
- Flux des soirées à venir : `https://lacaravanereims.com/api/soirees?agenda=1` (JSON, lecture seule). Régénéré depuis index.html par `deploy.sh` (`agenda-build.js`).
