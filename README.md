# lark-bot-sav

Deux services qui travaillent ensemble pour qu'une facture materielle Alpha
Motors s'obtienne en une phrase, depuis Lark.

## Ce que ca fait

On ecrit au bot en francais courant — un nom de client, un numero de chassis,
un numero de commande ou de facture materielle. Il retrouve le dossier, dit ou
en est la facture, et quand elle est emissible il rend un bouton de
telechargement du PDF. Si le numero manque, il le fait attribuer par Odoo.

Il repond aussi a « qu'est-ce qui attend ? », aux questions sur la carte grise,
l'assurance, l'entretien et les paiements d'un client.

## Les deux services

**`dossier-client/`** — console web Next.js et, surtout, le **moteur de
controle**. C'est le seul endroit ou vivent les regles de la facture
materielle : transfert non annule, numero attribue et unique, paiements
encaisses, chassis present, prix rattache a la ligne de commande. Elle expose
ces regles en API pour que le bot les interroge au lieu de les reimplementer.

**`bot-lark/`** — le bot Lark. Il se connecte en **WebSocket sortant** vers
Lark : aucune URL publique, aucun port ouvert, aucun secret de webhook a
valider. Un modele de langage choisit quel outil appeler ; les faits viennent
toujours de la console, jamais du modele.

## Deux regles qui ont coute cher a apprendre

**Le numero de facture materielle ne se calcule jamais.** Il se tire de la
sequence Odoo `delivery.facture.materielle` via l'action serveur, de facon
atomique. Un calcul « plus grand numero + 1 » ignore le compteur de la sequence
et cree des doublons — c'est arrive.

**Le numero de chassis fait foi dans le LOT Odoo**, pas dans le champ texte.
Deux champs pour une meme valeur finissent toujours par diverger.

## Deployer depuis Portainer

Pile Git, fichier `docker-compose.yml` a la racine. Variables a declarer dans
Portainer :

| Variable | Role |
|---|---|
| `ODOO_URL` `ODOO_DB` `ODOO_USER` `ODOO_PASSWORD` | compte Odoo du service |
| `APP_PASSWORD` | mot de passe partage de la console |
| `SESSION_SECRET` | longue chaine aleatoire, signe le cookie |
| `BOT_TOKEN` | jeton que le bot presente a l'API de la console |
| `SUPABASE_URL` `SUPABASE_KEY` | notre base : suivi des commandes et rattachements BL-commande. Sans elles, `/suivi` et `/transit` l'annoncent au lieu d'afficher du vide |
| `DOCUMENTS_SOURCE` | `supabase` pour lire l'index documentaire en base, defaut `disque` |
| `LARK_APP_ID` `LARK_APP_SECRET` | application Lark |
| `OPENROUTER_API_KEY` | cle du modele de langage |
| `OPENROUTER_MODEL` | defaut `xiaomi/mimo-v2.6-flash` |
| `PORT_CONSOLE` | defaut `3200` |
| `DEMO` | `1` pour tourner sans Odoo sur des donnees fictives |

Le compte Odoo a besoin de la lecture, du droit d'ecriture sur `stock.picking`
et de pouvoir executer l'action serveur de numerotation.

Declarer une variable dans Portainer ne suffit pas : le service ne la recoit
que si `docker-compose.yml` la transmet dans son bloc `environment`. Les deux
listes doivent donc rester d'accord — c'est ce desaccord qui a fait tourner
`/suivi` et `/transit` a vide le 18/12/2026.

Cote Lark : activer le mode connexion longue, l'abonnement
`im.message.receive_v1`, et ajouter le bot a une conversation.
