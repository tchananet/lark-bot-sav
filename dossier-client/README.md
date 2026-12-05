# Dossier client — Alpha Motors

Console **interne** et **en lecture seule** sur Odoo. Elle répond à une question
précise : *la facture matérielle de ce client est-elle prête, et si non, qu'est-ce
qui manque ?* Plus le dossier complet du client sous les yeux quand il appelle.

Elle **ne modifie rien** dans Odoo. Aucune méthode d'écriture n'est exposée dans
`src/lib/odoo.ts`.

## Pourquoi elle existe

Les factures matérielles sont faites sur demande par M. William, Mme Avigail,
Mme Isabelle ou le service IT, au moment de souscrire l'assurance ou de livrer le
véhicule. C'est à ce moment-là qu'on découvre que quelque chose n'a pas été
enregistré — devant le client. Cette console déplace la découverte en amont.

## Les contrôles

Chacun vient d'un défaut réellement constaté en production en novembre 2026, pas
d'une bonne pratique théorique. Ils vivent dans `src/lib/controles.ts`, **écrits
une seule fois**, et sont exposés en API pour que le bot Lark les interroge au
lieu de réimplémenter la même logique.

**Bloquants** — sans eux le document est inutilisable :

| Contrôle | Ce qui arrive sinon |
|---|---|
| Transfert non annulé | `FACT/MAT 260073` est attaché à un transfert annulé : numéro brûlé |
| Numéro attribué et unique | `250023` existe en double, `250033` en triple |
| Paiements encaissés | solde restant |
| Numéro de châssis | « N.Ch : » sort vide — or c'est ce que l'assurance réclame |
| Prix rattaché à la ligne de commande | la colonne Montant T.T.C. sort **vide** |

**Avertissements** — le document sort, mais imparfait : caractéristiques
techniques du produit vides, transfert non validé (Date Livraison vide),
condition de paiement en plusieurs tranches (le tableau affiche des lettrages
partiels au lieu des versements réels), fiche client avec NIU à « 0 », adresse
vide ou téléphone en doublon.

## Accès

**Un seul mot de passe partagé** pour toute l'équipe. Ce n'est pas de
l'authentification : pas de comptes, pas de rôles, et le journal ne dira jamais
qui a consulté quoi. C'est un verrou pour que le carnet clients ne soit pas en
libre accès à qui tombe sur l'URL. Le jour où il faudra savoir qui a fait quoi,
il faudra de vrais comptes.

## Mode démonstration

`DEMO=1` dans le `.env` fait tourner l'app **sans aucun appel à Odoo**, sur huit
vrais dossiers figés au 24/11/2026 — choisis pour montrer chaque état de badge :
Abena Martial et Nkolo prêts, Samba sans caractéristiques, Eyenga avec un NIU à
« 0 », Tankou et Onana incomplets, LIN WEI sur un transfert annulé, ORIFLAMME
sans prix rattaché. Un ruban ambre le signale sur toutes les pages.

Mets `DEMO=0` ou supprime la ligne pour repasser en réel.

## Installation

```bash
docker compose up -d --build   # http://localhost:3200
```

Ou sans Docker :

```bash
npm install
cp .env.example .env.local   # puis remplis les valeurs
npm run dev                  # http://localhost:3000
```

### L'utilisateur Odoo

Crée un **utilisateur Odoo dédié en lecture seule**. N'utilise pas le compte de
Tchana Netacy : il porte une soixantaine de groupes dont des droits
d'administration, et ces identifiants vivraient dans l'environnement d'une app
web. Groupes suffisants : *Ventes (lecture)*, *Comptabilité (lecture seule)*,
*Inventaire (utilisateur)*.

## Déploiement sur le VPS

```bash
docker compose --env-file .env up -d --build
```

Le conteneur écoute sur **3200**. Branche le sous-domaine dédié dessus dans Nginx
Proxy Manager.

> **Le déploiement est à faire par toi.** Je ne touche pas à Portainer.

## Si Odoo ne répond pas

`app.alphamotors-cameroun.com` est derrière un tunnel Cloudflare qui est tombé
deux fois en 24 h les 19 et 24 novembre 2026 (**erreur 1033**). Ce n'est pas Odoo
qui plante, c'est le tunnel. L'app affiche « Odoo injoignable » au lieu de
planter — mais la cause est à chercher côté `cloudflared` sur le serveur.

## État

**Fait** — recherche (client, châssis, commande, n° FACT/MAT), liste avec badge
prête/incomplet, fiche avec les contrôles et les paiements du client, API
`/api/controles/<id>` pour le bot, Docker.

**Fait aussi** — les blocs véhicule (couleur, étape du pipeline, douane),
assurance (dates et certificat depuis `stock.lot`), carte grise
(`dossier.carte.grise`) et SAV (`x_service_apres_ventes` : kilométrage,
prochaine vidange, type d'huile, montant garage). Les fiches SAV restées
nommées « Nouveau » sont signalées comme telles plutôt que présentées comme de
vraies interventions — il y en a environ 80 sur 89 dans la base.

**À vérifier dès qu'Odoo répond** : le bloc carte grise. Ce modèle n'a jamais
été inspecté — il compte **0 dossier** à ce jour — donc le champ qui pointe vers
le client est **découvert à l'exécution** (via `ir.model.fields`) au lieu d'être
codé en dur. Si la découverte échoue, le bloc affiche son erreur et le reste de
la page continue de fonctionner.

**Testé** le 24/11/2026 en Docker : build Next.js (donc vérification des types)
OK, redirection vers la connexion sans cookie, refus du mauvais mot de passe,
cookie posé avec le bon, et affichage propre de « Odoo injoignable » quand les
identifiants Odoo manquent.

**Pas encore testé** : les lectures Odoo elles-mêmes — le serveur était down et
l'utilisateur en lecture seule reste à créer. Les noms de modèles et de champs
ont tous été vérifiés en lecture cette semaine, mais la première requête réelle
reste à faire.
