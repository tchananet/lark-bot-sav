"""
Acces a la console « dossier client ».

C'est la SEULE source de faits du bot. Les regles de la facture materielle
vivent dans `dossier-client/src/lib/controles.ts` et nulle part ailleurs : si on
les reimplementait ici, les deux versions divergeraient en quelques mois.

L'appel est interne au reseau Docker (`http://dossier-client:3000`), il ne
sort donc pas sur Internet.
"""

import os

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
