"""
Acces a la console « dossier client ».

C'est la SEULE source de faits du bot. Les regles de la facture materielle
vivent dans `dossier-client/src/lib/controles.ts` et nulle part ailleurs : si on
les reimplementait ici, les deux versions divergeraient en quelques mois.

L'appel est interne au reseau Docker (`http://dossier-client:3000`), il ne
sort donc pas sur Internet.
"""

import os
import re

import requests

CONSOLE_URL = os.environ.get("CONSOLE_URL", "http://dossier-client:3000").rstrip("/")
BOT_TOKEN = os.environ.get("BOT_TOKEN", "")

_ENTETES = {"X-Jeton-Bot": BOT_TOKEN}


def lire(chemin):
    """GET. Retourne (code HTTP, donnees). Code 0 = la console n'a pas repondu."""
    try:
        reponse = requests.get(CONSOLE_URL + chemin, headers=_ENTETES, timeout=40)
        try:
            return reponse.status_code, reponse.json()
        except ValueError:
            return reponse.status_code, {"erreur": "Reponse illisible de la console"}
    except Exception as erreur:
        return 0, {"erreur": "Console injoignable : {}".format(erreur)}


def telecharger(chemin):
    """
    GET d'un FICHIER. Retourne (code HTTP, octets, nom de fichier).

    En cas de refus, `octets` vaut None et le troisieme element porte le
    message d'erreur de la console : c'est elle qui sait pourquoi un dossier
    n'est pas emissible, le bot ne le redecide pas.

    Le delai est large (120 s) : le rendu QWeb d'un rapport Studio avec images
    prend plusieurs secondes, et la console doit en plus ouvrir une session
    web Odoo avant.
    """
    try:
        reponse = requests.get(
            CONSOLE_URL + chemin, headers=_ENTETES, timeout=120
        )
    except Exception as erreur:
        return 0, None, "Console injoignable : {}".format(erreur)

    if reponse.status_code != 200:
        try:
            detail = reponse.json()
            manques = detail.get("manques") or []
            if manques:
                return reponse.status_code, None, "{} — {}".format(
                    detail.get("erreur", "Refus"),
                    " ; ".join(
                        "{} : {}".format(m.get("libelle"), m.get("detail"))
                        for m in manques
                    ),
                )
            return reponse.status_code, None, detail.get("erreur", "Refus")
        except ValueError:
            return reponse.status_code, None, "Reponse illisible de la console"

    # On verifie le type : une page d'erreur HTML avec un code 200 ne doit pas
    # etre envoyee dans Lark comme si c'etait la facture.
    type_contenu = reponse.headers.get("Content-Type", "")
    if "application/pdf" not in type_contenu:
        return 200, None, "La console n'a pas rendu un PDF ({})".format(type_contenu)

    nom = "facture.pdf"
    disposition = reponse.headers.get("Content-Disposition", "")
    trouve = re.search(r'filename="([^"]+)"', disposition)
    if trouve:
        nom = trouve.group(1)

    return 200, reponse.content, nom


def ecrire(chemin, charge):
    """POST. Retourne (code HTTP, donnees)."""
    try:
        reponse = requests.post(
            CONSOLE_URL + chemin,
            headers=dict(_ENTETES, **{"Content-Type": "application/json"}),
            json=charge,
            timeout=90,
        )
        try:
            return reponse.status_code, reponse.json()
        except ValueError:
            return reponse.status_code, {"erreur": "Reponse illisible de la console"}
    except Exception as erreur:
        return 0, {"erreur": "Console injoignable : {}".format(erreur)}
