"""
Bot Lark « Documents clients & SAV » — Alpha Motors.

On lui ecrit en langage courant (« il me faut la facture de Abena Martial », un
numero de chassis, « et pour Nkolo ? ») et il repond par l'etat du dossier,
avec un bouton de telechargement quand la facture est emissible.

Trois choix d'architecture a garder en tete :

1. **WebSocket en connexion longue.** Le bot se connecte SORTANT vers Lark.
   Aucune URL publique, aucun port ouvert, aucun secret de webhook a valider —
   donc pas le piege du 403 « secret not valid » rencontre sur n8n.

2. **Zero logique metier ici.** Les regles de la facture materielle vivent dans
   la console (`dossier-client/src/lib/controles.ts`) et sont interrogees par
   HTTP (voir console.py). Une seule implementation, un seul endroit a corriger.

3. **La carte est construite par ce code, pas par le modele de langage.** Le
   modele (voir agent.py) choisit un outil ; le numero, le statut et les
   blocages affiches viennent toujours d'Odoo. Un numero de facture materielle
   ne doit jamais sortir d'un modele : il se tire de la sequence Odoo.

Le telechargement pointe directement sur le rapport Odoo : la personne est deja
connectee a Odoo dans son navigateur, donc le PDF s'ouvre avec sa session. Le
bot ne manipule aucun fichier.
"""

import json
import os
import re
import sys
import threading

import lark_oapi as lark
import requests

import agent

APP_ID = os.environ.get("LARK_APP_ID", "")
APP_SECRET = os.environ.get("LARK_APP_SECRET", "")
ODOO_URL = os.environ.get("ODOO_URL", "").rstrip("/")

# Rapport Studio « Transfert Rapport » (ir.actions.report id 1287).
NOM_RAPPORT = "studio_customization.studio_report_docume_5186309a-8879-41ce-807c-a611eeaa5e05"

BASE_LARK = "https://open.larksuite.com/open-apis"

# Lark redelivre un evenement quand il n'a pas eu notre 200 a temps. Sans ce
# garde-fou, une requete lente se traduit par deux reponses identiques.
_vus = set()
_verrou = threading.Lock()

# Fil de conversation par salon, pour que « et pour Nkolo ? » fonctionne.
_fils = {}
_verrou_fils = threading.Lock()

_jeton = {"valeur": None}
_cache_noms = {}


def jeton_lark():
    """tenant_access_token, redemande des qu'un appel echoue pour jeton expire."""
    if _jeton["valeur"]:
        return _jeton["valeur"]
    try:
        reponse = requests.post(
            BASE_LARK + "/auth/v3/tenant_access_token/internal",
            json={"app_id": APP_ID, "app_secret": APP_SECRET},
            timeout=15,
        )
        donnees = reponse.json()
        if donnees.get("code") == 0:
            _jeton["valeur"] = donnees.get("tenant_access_token")
            return _jeton["valeur"]
        print(
            "[lark] token refuse : code={} msg={}".format(
                donnees.get("code"), donnees.get("msg")
            ),
            file=sys.stderr,
        )
    except Exception as erreur:
        print("[lark] token injoignable : {}".format(erreur), file=sys.stderr)
    return None


def repondre(message_id, contenu, type_msg="interactive"):
    """Repond dans le fil du message recu, avec un re-essai si le jeton a expire."""
    for essai in (1, 2):
        jeton = jeton_lark()
        if not jeton:
            return
        try:
            reponse = requests.post(
                "{}/im/v1/messages/{}/reply".format(BASE_LARK, message_id),
                headers={
                    "Authorization": "Bearer " + jeton,
                    "Content-Type": "application/json",
                },
                json={
                    "content": json.dumps(contenu, ensure_ascii=False),
                    "msg_type": type_msg,
                },
                timeout=20,
            )
            donnees = reponse.json()
            if donnees.get("code") == 0:
                return
            # 99991663 / 99991664 : jeton expire — on le jette et on retente.
            if essai == 1 and donnees.get("code") in (99991663, 99991664):
                _jeton["valeur"] = None
                continue
            print(
                "[lark] envoi refuse : code={} msg={}".format(
                    donnees.get("code"), donnees.get("msg")
                ),
                file=sys.stderr,
            )
            return
        except Exception as erreur:
            print("[lark] envoi impossible : {}".format(erreur), file=sys.stderr)
            return


def texte(message):
    return {"text": message}


def nom_demandeur(open_id):
    """
    Nom lisible de la personne, pour la trace dans le chatter Odoo.

    La fiche contact n'est lisible que si l'app a la portee voulue dans Lark
    (au 26/11/2026 elle ne couvre qu'une seule personne). A defaut on retombe
    sur l'open_id : moins lisible, mais la tracabilite reste.
    """
    if not open_id:
        return "un utilisateur Lark"
    if open_id in _cache_noms:
        return _cache_noms[open_id]

    valeur = "Lark {}".format(open_id)
    jeton = jeton_lark()
    if jeton:
        try:
            reponse = requests.get(
                "{}/contact/v3/users/{}?user_id_type=open_id".format(BASE_LARK, open_id),
                headers={"Authorization": "Bearer " + jeton},
                timeout=15,
            )
            donnees = reponse.json()
            if donnees.get("code") == 0:
                utilisateur = (donnees.get("data") or {}).get("user") or {}
                nom = utilisateur.get("name")
                courriel = utilisateur.get("enterprise_email") or utilisateur.get("email")
                if nom and courriel:
                    # Parentheses et non chevrons : le corps du chatter Odoo passe
                    # par un echappement HTML, un « <mail@x> » y serait illisible.
                    valeur = "{} ({})".format(nom, courriel)
                elif nom:
                    valeur = nom
        except Exception:
            pass

    _cache_noms[open_id] = valeur
    return valeur


def lien_pdf(picking_id):
    return "{}/report/pdf/{}/{}".format(ODOO_URL, NOM_RAPPORT, picking_id)


def _televerser_fichier(octets, nom):
    """
    Depose un fichier chez Lark et rend sa file_key.

    Lark exige deux temps : on televerse d'abord (im/v1/files), puis on envoie
    un message qui ne porte que la cle. On ne peut pas joindre les octets
    directement a un message.
    """
    for essai in (1, 2):
        jeton = jeton_lark()
        if not jeton:
            return None
        try:
            reponse = requests.post(
                BASE_LARK + "/im/v1/files",
                headers={"Authorization": "Bearer " + jeton},
                data={"file_type": "pdf", "file_name": nom},
                files={"file": (nom, octets, "application/pdf")},
                timeout=60,
            )
            donnees = reponse.json()
            if donnees.get("code") == 0:
                return (donnees.get("data") or {}).get("file_key")
            if essai == 1 and donnees.get("code") in (99991663, 99991664):
                _jeton["valeur"] = None
                continue
            print(
                "[lark] televersement refuse : code={} msg={}".format(
                    donnees.get("code"), donnees.get("msg")
                ),
                file=sys.stderr,
            )
            return None
        except Exception as erreur:
            print("[lark] televersement impossible : {}".format(erreur), file=sys.stderr)
            return None
    return None


def envoyer_facture(message_id, picking_id):
    """
    Depose le PDF de la facture materielle dans le fil de la conversation.

    Les octets viennent de la console : c'est elle qui detient les
    identifiants Odoo, et c'est elle qui refait tourner les controles avant de
    rendre le fichier. Le bot ne decide donc jamais si un document peut sortir.

    Rend True si le fichier est parti. En cas d'echec on ne dit rien ici : la
    carte precedente porte deja le bouton de telechargement, qui reste un
    chemin valable.
    """
    code, octets, nom = console.telecharger("/api/pdf/{}".format(picking_id))
    if octets is None:
        print(
            "[bot] PDF indisponible pour le transfert {} (HTTP {}) : {}".format(
                picking_id, code, nom
            ),
            file=sys.stderr,
        )
        return False

    cle = _televerser_fichier(octets, nom)
    if not cle:
        return False

    repondre(message_id, {"file_key": cle}, "file")
    return True


def carte_dossier(dossier, commentaire=""):
    """Carte d'un dossier : l'etat, et le bouton si c'est emissible."""
    client = dossier.get("client") or "Client inconnu"
    vehicule = dossier.get("vehicule") or "—"
    chassis = dossier.get("chassis") or ""
    livre = dossier.get("livreLe") or ""
    pret = bool(dossier.get("pret"))
    controles = dossier.get("controles") or []

    entete = ["**" + vehicule + "**"]
    if chassis:
        entete.append("Chassis : `" + chassis + "`")
    entete.append("Livre le " + livre if livre else "Pas encore livre")

    elements = [
        {"tag": "div", "text": {"tag": "lark_md", "content": "\n".join(entete)}},
        {"tag": "hr"},
    ]

    if pret:
        elements.append({
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": "Facture materielle **{}**".format(
                    dossier.get("numeroFactureMaterielle")
                ),
            },
        })
        # Avertissements non bloquants : le document sort, mais incomplet.
        avertissements = [
            c for c in controles if not c.get("bloquant") and not c.get("ok")
        ]
        if avertissements:
            detail = "\n".join("· " + str(c.get("detail")) for c in avertissements)
            elements.append(
                {"tag": "div", "text": {"tag": "lark_md", "content": detail}}
            )
        elements.append({
            "tag": "action",
            "actions": [{
                "tag": "button",
                "text": {"tag": "plain_text", "content": "Telecharger le PDF"},
                "type": "primary",
                "url": lien_pdf(dossier.get("pickingId")),
            }],
        })
    else:
        manquants = [c for c in controles if c.get("bloquant") and not c.get("ok")]
        corps = ["**Pas encore emissible.** Il manque :"]
        for controle in manquants:
            corps.append(
                "· **{}** — {}".format(controle.get("libelle"), controle.get("detail"))
            )
            if controle.get("quoiFaire"):
                corps.append("  " + str(controle.get("quoiFaire")))
        elements.append(
            {"tag": "div", "text": {"tag": "lark_md", "content": "\n".join(corps)}}
        )

    if commentaire:
        elements.append({"tag": "hr"})
        elements.append(
            {"tag": "div", "text": {"tag": "lark_md", "content": commentaire}}
        )

    return {
        "config": {"wide_screen_mode": True},
        "header": {
            "title": {"tag": "plain_text", "content": client},
            "template": "green" if pret else "orange",
        },
        "elements": elements,
    }


def carte_refus(refus, commentaire=""):
    """L'attribution a ete refusee : on dit pourquoi, en clair."""
    lignes = ["**{}**".format(refus.get("erreur") or "Demande refusee")]
    if refus.get("detail"):
        lignes.append(str(refus["detail"]))
    for bloquant in refus.get("bloquants") or []:
        lignes.append(
            "· **{}** — {}".format(bloquant.get("libelle"), bloquant.get("detail"))
        )
        if bloquant.get("quoiFaire"):
            lignes.append("  " + str(bloquant["quoiFaire"]))
    if refus.get("quoiFaire"):
        lignes.append(str(refus["quoiFaire"]))
    if refus.get("reessayer"):
        lignes.append("Reessaie dans quelques minutes.")
    if commentaire:
        lignes.append("")
        lignes.append(commentaire)

    return {
        "config": {"wide_screen_mode": True},
        "header": {
            "title": {"tag": "plain_text", "content": "Demande refusee"},
            "template": "red",
        },
        "elements": [
            {"tag": "div", "text": {"tag": "lark_md", "content": "\n".join(lignes)}}
        ],
    }


def carte_attente(attente):
    """Ce qui attend : le decompte par cause, puis les dossiers."""
    total = attente.get("nombre") or 0
    lignes = []

    causes = attente.get("parCause") or {}
    if causes:
        lignes.append("**Par cause**")
        for cause, nombre in causes.items():
            lignes.append("· {} — **{}**".format(cause, nombre))
        lignes.append("")

    lignes.append("**Les dossiers**")
    resultats = attente.get("resultats") or []
    for r in resultats[:25]:
        lignes.append(
            "· **{}** — {} — _{}_".format(
                r.get("client") or "?",
                (r.get("vehicule") or "—")[:34],
                " · ".join(r.get("manques") or []),
            )
        )
    if len(resultats) > 25:
        lignes.append("")
        lignes.append("… et {} autres.".format(len(resultats) - 25))

    return {
        "config": {"wide_screen_mode": True},
        "header": {
            "title": {
                "tag": "plain_text",
                "content": "{} bon{} prêt{} bloqué{}".format(
                    total, *(("s",) * 3 if total > 1 else ("",) * 3)
                ),
            },
            "template": "orange" if total else "green",
        },
        "elements": [
            {"tag": "div", "text": {"tag": "lark_md", "content": "\n".join(lignes)}}
        ],
    }


def carte_complements(c):
    """Carte grise, assurance et entretien. On distingue « absent » d'« illisible »."""
    lignes = ["**{}**".format(c.get("vehicule") or "—")]
    if c.get("chassis"):
        lignes.append("Chassis : `{}`".format(c["chassis"]))
    lignes.append("")

    lignes.append("**Carte grise**")
    if c.get("carteGriseErreur"):
        lignes.append("_Donnee illisible : {}_".format(c["carteGriseErreur"]))
    elif c.get("carteGrise"):
        for d in c["carteGrise"]:
            lignes.append("· {} — **{}** ({})".format(
                d.get("reference"), d.get("etape"), d.get("date")))
    else:
        lignes.append("_Aucun dossier de carte grise_")

    lignes.append("")
    lignes.append("**Assurance**")
    a = c.get("assurance") or {}
    if c.get("vehiculeErreur"):
        lignes.append("_Donnee illisible : {}_".format(c["vehiculeErreur"]))
    elif a.get("fin") and a["fin"] != "—":
        lignes.append("· Jusqu'au **{}**".format(a["fin"]))
        if a.get("numeroCertificat") and a["numeroCertificat"] != "—":
            lignes.append("· Certificat {}".format(a["numeroCertificat"]))
    else:
        lignes.append("_Pas de date de fin d'assurance_")

    lignes.append("")
    lignes.append("**Entretien**")
    e = c.get("entretien")
    if c.get("savErreur"):
        lignes.append("_Donnee illisible : {}_".format(c["savErreur"]))
    elif e:
        if e.get("prochaineVidange") is not None:
            lignes.append("· Prochaine vidange a **{} km**".format(
                "{:,}".format(e["prochaineVidange"]).replace(",", " ")))
        km = (" a {} km".format("{:,}".format(e["kilometrage"]).replace(",", " "))
              if e.get("kilometrage") is not None else "")
        lignes.append("· Dernier passage : {}{}".format(e.get("date"), km))
        if e.get("typeHuile") and e["typeHuile"] != "—":
            lignes.append("· Huile : {}".format(e["typeHuile"]))
    else:
        lignes.append("_Aucune intervention renseignee_")

    vides = c.get("interventionsNonRemplies") or 0
    if vides:
        lignes.append("")
        lignes.append("_{} fiche(s) SAV creee(s) mais jamais remplie(s)._".format(vides))

    return {
        "config": {"wide_screen_mode": True},
        "header": {
            "title": {"tag": "plain_text", "content": c.get("client") or "Dossier"},
            "template": "blue",
        },
        "elements": [
            {"tag": "div", "text": {"tag": "lark_md", "content": "\n".join(lignes)}}
        ],
    }


def fcfa(montant):
    if montant is None:
        return "—"
    return "{:,} FCFA".format(int(montant)).replace(",", " ")


def carte_paiements(pa):
    """Les versements, le total encaisse et le reste du."""
    lignes = []
    versements = pa.get("paiements") or []
    if not versements:
        lignes.append("_Aucun paiement enregistre._")
    else:
        for v in versements:
            marque = "" if v.get("lettre") else "  ⚠ non affecte"
            lignes.append("· {} — **{}** — {}{}".format(
                v.get("date"), fcfa(v.get("montant")), v.get("journal"), marque))
        lignes.append("")
        lignes.append("**Total encaisse : {}**".format(fcfa(pa.get("totalEncaisse"))))
        if pa.get("montantFacture") is not None:
            lignes.append("Facture : {}".format(fcfa(pa.get("montantFacture"))))
        reste = pa.get("resteAEncaisser")
        if reste:
            lignes.append("**Reste a encaisser : {}**".format(fcfa(reste)))
        elif reste == 0:
            lignes.append("Solde a zero.")
        if pa.get("nombreNonAffectes"):
            lignes.append("")
            lignes.append(
                "_{} versement(s) encaisse(s) mais non lettre(s) : ils ne reduisent "
                "pas le solde cote Odoo._".format(pa["nombreNonAffectes"]))

    solde_ok = pa.get("resteAEncaisser") == 0
    return {
        "config": {"wide_screen_mode": True},
        "header": {
            "title": {"tag": "plain_text", "content": pa.get("client") or "Paiements"},
            "template": "green" if solde_ok else "orange",
        },
        "elements": [
            {"tag": "div", "text": {"tag": "lark_md", "content": "\n".join(lignes)}}
        ],
    }


def nettoyer(brut):
    """Retire les mentions @bot et normalise les espaces."""
    sans_mention = re.sub(r"@_user_\d+", " ", brut or "")
    return " ".join(sans_mention.split()).strip()


def fil(chat_id):
    """Historique de conversation du salon, cree a la demande."""
    with _verrou_fils:
        return _fils.setdefault(chat_id or "direct", [])


def traiter(message_id, chat_id, demande, open_id):
    demande = nettoyer(demande)
    if not demande:
        repondre(
            message_id,
            texte("Dis-moi quel client ou quel vehicule t'interesse."),
            "text",
        )
        return

    resultat = agent.traiter(demande, fil(chat_id), nom_demandeur(open_id))

    # Des qu'on a des donnees d'Odoo, on envoie une carte ; le texte du modele
    # n'est alors qu'un commentaire, jamais la source du numero ou du statut.
    if resultat.complements:
        repondre(message_id, carte_complements(resultat.complements))
    elif resultat.paiements:
        repondre(message_id, carte_paiements(resultat.paiements))
    elif resultat.attente:
        repondre(message_id, carte_attente(resultat.attente))
    elif resultat.dossier:
        repondre(message_id, carte_dossier(resultat.dossier, resultat.texte))
        # Le dossier est emissible : on depose le PDF dans le fil, en plus du
        # bouton. Le bouton seul obligeait a etre connecte a Odoo dans son
        # navigateur ; depuis un telephone, cela revenait a ne pas avoir la
        # facture. Si le depot echoue, le bouton reste la.
        if resultat.dossier.get("pret"):
            envoyer_facture(message_id, resultat.dossier.get("pickingId"))
    elif resultat.refus:
        repondre(message_id, carte_refus(resultat.refus, resultat.texte))
    else:
        repondre(
            message_id,
            texte(resultat.texte or "Je n'ai pas compris la demande."),
            "text",
        )


def deja_vu(message_id):
    """Anti-doublon sur les redelivraisons Lark. True = deja traite."""
    with _verrou:
        if message_id in _vus:
            return True
        _vus.add(message_id)
        if len(_vus) > 500:
            for vieux in list(_vus)[:100]:
                _vus.discard(vieux)
    return False


def sur_message(data):
    try:
        message = data.event.message
        message_id = message.message_id

        if deja_vu(message_id):
            return

        if message.message_type != "text":
            repondre(
                message_id,
                texte(
                    "Je ne lis que le texte pour l'instant. Donne-moi un nom de "
                    "client, un numero de chassis ou un numero FACT/MAT."
                ),
                "text",
            )
            return

        # En groupe, on ne repond que si on est mentionne — sinon le bot
        # commenterait toutes les conversations de l'equipe.
        if message.chat_type == "group" and not message.mentions:
            return

        open_id = None
        try:
            open_id = data.event.sender.sender_id.open_id
        except Exception:
            pass

        contenu = json.loads(message.content or "{}")
        traiter(message_id, message.chat_id, contenu.get("text", ""), open_id)

    except Exception as erreur:
        print("[bot] erreur de traitement : {}".format(erreur), file=sys.stderr)


def main():
    manquants = [
        nom
        for nom, valeur in (
            ("LARK_APP_ID", APP_ID),
            ("LARK_APP_SECRET", APP_SECRET),
            ("BOT_TOKEN", os.environ.get("BOT_TOKEN", "")),
            ("ODOO_URL", ODOO_URL),
        )
        if not valeur
    ]
    if manquants:
        print("Configuration incomplete : " + ", ".join(manquants), file=sys.stderr)
        sys.exit(1)

    if not jeton_lark():
        print(
            "Impossible d'obtenir un tenant_access_token — verifie APP_ID et APP_SECRET.",
            file=sys.stderr,
        )
        sys.exit(1)
    print("[bot] authentification Lark OK")

    if agent.CLE:
        print("[bot] agent de langage : {}".format(agent.MODELE))
    else:
        print(
            "[bot] ATTENTION : OPENROUTER_API_KEY absente — pas de comprehension "
            "du langage courant",
            file=sys.stderr,
        )

    handler = (
        lark.EventDispatcherHandler.builder("", "")
        .register_p2_im_message_receive_v1(sur_message)
        .build()
    )

    client = lark.ws.Client(
        APP_ID,
        APP_SECRET,
        event_handler=handler,
        # Indispensable : le SDK vise Feishu (Chine) par defaut. Nos apps sont
        # sur larksuite.com (international) — sans ca, il se connecte au mauvais
        # domaine. auto_reconnect est deja True par defaut.
        domain=lark.LARK_DOMAIN,
        log_level=lark.LogLevel.INFO,
    )
    print("[bot] ouverture de la connexion longue vers Lark…")
    client.start()


if __name__ == "__main__":
    main()
