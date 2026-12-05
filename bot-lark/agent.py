"""
Agent conversationnel du bot : comprendre une demande en langage courant.

Le modele ne REPOND pas de sa tete : il choisit un outil, et tous les faits
viennent du resultat de l'outil. Trois raisons de tenir cette ligne :

1. Un numero de facture materielle ne doit jamais sortir d'un modele de langage.
   Il se tire de la sequence Odoo, c'est la seule source legitime.
2. La carte envoyee dans Lark est construite par le code a partir des donnees
   d'outil, pas a partir du texte du modele. Un statut ou un numero ne peut donc
   pas etre invente, meme si le modele se trompe.
3. L'outil d'attribution passe par `POST /api/facture/<id>`, qui refuse de
   lui-meme un transfert annule, sans chassis, non encaisse, ou dont le numero
   est en doublon. Le garde-fou est dans le code, pas dans la consigne : une
   consigne se contourne.

La boucle d'outils est bornee : un modele qui tournerait en rond couterait de
l'argent sans rien produire.
"""

import json
import os

import requests

import console

CLE = os.environ.get("OPENROUTER_API_KEY", "")
MODELE = os.environ.get("OPENROUTER_MODEL", "xiaomi/mimo-v2.6-flash")
URL = "https://openrouter.ai/api/v1/chat/completions"

# Nombre maximum d'aller-retours avec le modele pour une seule demande.
TOURS_MAX = 5

CONSIGNE = """Tu es l'assistant des documents clients et du SAV d'Alpha Motors Cameroun.
Tu reponds en francais, brievement, sans fioritures.

Ton role : retrouver un dossier de livraison et dire ou en est sa facture
materielle. Tu peux aussi faire attribuer le numero quand il manque.

Regles absolues :
- Tu ne connais AUCUN fait par toi-meme. Pour chaque demande, utilise les outils.
- chercher ne donne que l'identite d'un dossier. Il ne dit RIEN de l'etat de la
  facture. Ne te prononce jamais sur une facture sans avoir appele etat_dossier :
  un numero peut exister et etre invalide (par exemple en doublon).
- Ne dis jamais « la facture est prete » si etat_dossier n'a pas rendu
  emissible = true.
- N'invente jamais un numero de facture, un nom de client, un vehicule, un
  chassis ni un montant. Si un outil ne te l'a pas donne, tu ne le sais pas.
- Si plusieurs dossiers correspondent, demande lequel au lieu de choisir.
- Pour « qu'est-ce qui attend / bloque », appelle ce_qui_attend. Annonce le total
  et le decompte par cause avant de citer des dossiers.
- Carte grise, assurance, vidange : carte_grise_et_entretien. Paiements, solde,
  « combien il a paye » : paiements. Il faut d'abord trouver le dossier avec
  chercher pour avoir son picking_id.
- Si un bloc est marque « illisible », dis que la donnee n'a pas pu etre lue —
  ne conclus jamais qu'elle est absente.
- Si rien ne correspond, dis-le et propose d'essayer le numero de chassis.
- Quand la facture n'a pas encore de numero et que rien d'autre ne bloque,
  appelle attribuer_numero. N'annonce jamais un numero avant de l'avoir recu.
- Si un outil refuse, explique ce qui bloque et ce qu'il y a a faire. Ne promets
  pas un document qui n'est pas emissible.

Pour chercher, extrais de la phrase le nom, le chassis, la commande ou le
numero FACT/MAT — pas la phrase entiere. « il me faut la facture de Abena Martial »
se cherche avec « Abena Martial »."""

OUTILS = [
    {
        "type": "function",
        "function": {
            "name": "chercher",
            "description": (
                "Cherche des dossiers et rend leur identite UNIQUEMENT (aucun "
                "etat, aucun numero de facture). Le terme doit etre un nom de "
                "client, un numero de chassis, un numero de commande (S00xxx) ou "
                "un numero de facture materielle (FACT/MAT 2600xx) — jamais une "
                "phrase complete."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "terme": {
                        "type": "string",
                        "description": "Nom, chassis, commande ou numero FACT/MAT",
                    }
                },
                "required": ["terme"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "etat_dossier",
            "description": (
                "Etat complet d'un dossier : numero de facture materielle, ce qui "
                "bloque son emission, vehicule, chassis, date de livraison."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "picking_id": {
                        "type": "integer",
                        "description": "Identifiant du transfert, rendu par chercher",
                    }
                },
                "required": ["picking_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "carte_grise_et_entretien",
            "description": (
                "Carte grise (etape du dossier), assurance (dates, certificat) et "
                "dernier entretien (kilometrage, prochaine vidange) d'un dossier. "
                "A utiliser pour « ou en est la carte grise de X », « jusqu'a quand "
                "il est assure », « c'est quand sa prochaine vidange »."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "picking_id": {
                        "type": "integer",
                        "description": "Identifiant du transfert, rendu par chercher",
                    }
                },
                "required": ["picking_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "paiements",
            "description": (
                "Paiements du client d'un dossier : chaque versement avec sa date, "
                "son montant et son mode, le total encaisse et le reste a encaisser. "
                "A utiliser pour « combien il a paye », « est-ce qu'il a solde », "
                "« il reste combien »."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "picking_id": {
                        "type": "integer",
                        "description": "Identifiant du transfert, rendu par chercher",
                    }
                },
                "required": ["picking_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "ce_qui_attend",
            "description": (
                "Liste les bons de livraison PRETS a livrer dont la facture "
                "materielle ne peut pas sortir, avec la cause de chaque blocage "
                "et un decompte par cause. A utiliser pour « qu'est-ce qui "
                "attend ? », « qu'est-ce qui bloque ? », « ou en est-on ? »."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "attribuer_numero",
            "description": (
                "Fait attribuer le numero de facture materielle par Odoo quand il "
                "manque, puis rend le lien du PDF. Refuse si le dossier n'est pas "
                "emissible. Sans effet si un numero existe deja."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "picking_id": {
                        "type": "integer",
                        "description": "Identifiant du transfert",
                    }
                },
                "required": ["picking_id"],
            },
        },
    },
]


class Resultat:
    """
    Ce que l'agent rend au bot.

    `dossier` et `refus` sont des donnees d'outil brutes : c'est le bot qui en
    fait une carte. Le `texte` du modele ne sert que quand il n'y a ni l'un ni
    l'autre (une question, une demande de precision).
    """

    def __init__(self):
        self.texte = ""
        self.dossier = None
        self.refus = None
        self.attente = None
        self.complements = None
        self.paiements = None


def _executer(nom, arguments, demandeur, resultat):
    """Execute un outil et renvoie ce qui sera donne a lire au modele."""
    if nom == "chercher":
        terme = (arguments.get("terme") or "").strip()
        if not terme:
            return {"erreur": "terme vide"}
        code, donnees = console.lire(
            "/api/recherche?q=" + requests.utils.quote(terme)
        )
        if code != 200:
            return {"erreur": donnees.get("erreur", code)}
        # On ne rend DELIBEREMENT aucun statut ici : ni numero, ni « prete ».
        # Le 26/11/2026, le modele a annonce « facture prete, aucun blocage »
        # pour FACT/MAT 260082 en se fiant au resume de la recherche, alors que
        # ce numero etait en doublon. Priver l'outil de cette information est
        # plus sur qu'une consigne : le modele ne PEUT plus se prononcer sans
        # appeler etat_dossier, qui fait tourner tous les controles.
        return {
            "nombre": donnees.get("nombre"),
            "resultats": [
                {
                    "picking_id": r.get("pickingId"),
                    "client": r.get("client"),
                    "vehicule": r.get("vehicule"),
                    "chassis": r.get("chassis"),
                }
                for r in (donnees.get("resultats") or [])[:10]
            ],
            "rappel": (
                "Cette liste n'indique aucun etat. Appelle etat_dossier pour "
                "savoir ou en est la facture materielle."
            ),
        }

    if nom == "etat_dossier":
        pid = arguments.get("picking_id")
        code, donnees = console.lire("/api/controles/{}".format(pid))
        if code != 200:
            return {"erreur": donnees.get("erreur", code), "reessayer": donnees.get("reessayer")}
        resultat.dossier = donnees
        resultat.refus = None
        return {
            "client": donnees.get("client"),
            "vehicule": donnees.get("vehicule"),
            "chassis": donnees.get("chassis"),
            "livre_le": donnees.get("livreLe") or None,
            "numero": donnees.get("numeroFactureMaterielle") or None,
            "emissible": donnees.get("pret"),
            "bloquants": [
                {"libelle": c.get("libelle"), "detail": c.get("detail")}
                for c in (donnees.get("controles") or [])
                if c.get("bloquant") and not c.get("ok")
            ],
        }

    if nom == "carte_grise_et_entretien":
        pid = arguments.get("picking_id")
        code, donnees = console.lire("/api/complements/{}".format(pid))
        if code != 200:
            return {"erreur": donnees.get("erreur", code), "reessayer": donnees.get("reessayer")}
        resultat.complements = donnees
        resultat.dossier = None
        resultat.refus = None
        # Les trois blocs ont chacun leur erreur : le module carte grise peut
        # etre injoignable sans que l'assurance le soit. On le dit au modele,
        # pour qu'il ne presente pas une absence de donnee comme une absence
        # de dossier.
        return {
            "client": donnees.get("client"),
            "vehicule": donnees.get("vehicule"),
            "chassis": donnees.get("chassis") or None,
            "carte_grise": donnees.get("carteGrise"),
            "carte_grise_illisible": donnees.get("carteGriseErreur"),
            "assurance": donnees.get("assurance"),
            "assurance_illisible": donnees.get("vehiculeErreur"),
            "dernier_entretien": donnees.get("entretien"),
            "fiches_sav_vides": donnees.get("interventionsNonRemplies"),
            "entretien_illisible": donnees.get("savErreur"),
        }

    if nom == "paiements":
        pid = arguments.get("picking_id")
        code, donnees = console.lire("/api/paiements/{}".format(pid))
        if code != 200:
            return {"erreur": donnees.get("erreur", code), "reessayer": donnees.get("reessayer")}
        resultat.paiements = donnees
        resultat.dossier = None
        resultat.refus = None
        return {
            "client": donnees.get("client"),
            "montant_facture": donnees.get("montantFacture"),
            "total_encaisse": donnees.get("totalEncaisse"),
            "reste_a_encaisser": donnees.get("resteAEncaisser"),
            "versements_non_affectes": donnees.get("nombreNonAffectes"),
            "versements": donnees.get("paiements"),
            "rappel": (
                "Les montants sont en FCFA. Un versement « non affecte » est "
                "encaisse mais pas lettre sur une facture : il ne reduit pas le "
                "solde cote Odoo."
            ),
        }

    if nom == "ce_qui_attend":
        code, donnees = console.lire("/api/attente")
        if code != 200:
            return {"erreur": donnees.get("erreur", code), "reessayer": donnees.get("reessayer")}
        resultat.attente = donnees
        return {
            "nombre": donnees.get("nombre"),
            "par_cause": donnees.get("parCause"),
            # On plafonne ce que lit le modele : 35 dossiers complets le
            # noieraient et couteraient cher en jetons. Le decompte par cause
            # porte l'essentiel du message.
            "exemples": (donnees.get("resultats") or [])[:15],
            "rappel": (
                "Donne le decompte par cause d'abord, puis quelques dossiers. "
                "Ne pretends pas lister les {} si tu n'en vois que 15.".format(
                    donnees.get("nombre")
                )
            ),
        }

    if nom == "attribuer_numero":
        pid = arguments.get("picking_id")
        code, donnees = console.ecrire(
            "/api/facture/{}".format(pid), {"demandeur": demandeur}
        )
        if code == 200:
            # On relit l'etat complet : la carte doit refleter Odoo, pas ma
            # supposition sur ce que l'attribution a produit.
            code2, complet = console.lire("/api/controles/{}".format(pid))
            if code2 == 200:
                resultat.dossier = complet
                resultat.refus = None
            return {
                "numero": donnees.get("numero"),
                "nouvellement_attribue": donnees.get("attribue"),
                "client": donnees.get("client"),
            }
        resultat.refus = donnees
        resultat.dossier = None
        return {
            "refuse": True,
            "erreur": donnees.get("erreur"),
            "detail": donnees.get("detail"),
            "bloquants": donnees.get("bloquants"),
            "quoiFaire": donnees.get("quoiFaire"),
        }

    return {"erreur": "outil inconnu : {}".format(nom)}


def _appeler_modele(messages):
    reponse = requests.post(
        URL,
        headers={
            "Authorization": "Bearer " + CLE,
            "Content-Type": "application/json",
        },
        json={
            "model": MODELE,
            "messages": messages,
            "tools": OUTILS,
            # Ce modele RAISONNE avant de repondre, et sa reflexion consomme
            # des jetons de sortie. Avec 700 le budget etait parfois epuise par
            # la seule reflexion : finish_reason=length, reponse vide, bot muet
            # (un echec sur cinq, constate le 26/11/2026). On laisse de la marge
            # et on demande une reflexion courte — choisir un outil ne demande
            # pas une dissertation.
            "max_tokens": 2500,
            "temperature": 0.1,
            "reasoning": {"effort": "low"},
        },
        timeout=60,
    )
    return reponse.json()


def traiter(demande, historique, demandeur):
    """
    Traite une demande. `historique` est la liste des tours precedents de ce
    salon (format messages OpenAI) ; elle est modifiee sur place pour que la
    suite de la conversation garde le fil.
    """
    resultat = Resultat()

    if not CLE:
        resultat.texte = (
            "Je ne sais pas encore comprendre le langage courant : la cle "
            "OPENROUTER_API_KEY n'est pas configuree. En attendant, donne-moi "
            "juste un nom, un chassis ou un numero FACT/MAT."
        )
        return resultat

    messages = [{"role": "system", "content": CONSIGNE}]
    messages.extend(historique)
    messages.append({"role": "user", "content": demande})

    for _ in range(TOURS_MAX):
        try:
            charge = _appeler_modele(messages)
        except Exception as erreur:
            resultat.texte = "Je n'ai pas pu reflechir a ta demande : {}".format(erreur)
            return resultat

        if "error" in charge:
            detail = charge["error"]
            if isinstance(detail, dict):
                detail = detail.get("message", detail)
            resultat.texte = "Le service de langage a refuse : {}".format(detail)
            return resultat

        choix = (charge.get("choices") or [{}])[0]
        message = choix.get("message") or {}
        appels = message.get("tool_calls") or []

        if choix.get("finish_reason") == "length" and not appels and not (
            message.get("content") or ""
        ).strip():
            resultat.texte = (
                "Ma reflexion a ete coupee avant d'aboutir. Reformule plus "
                "court, ou donne-moi directement un nom ou un numero de chassis."
            )
            return resultat

        messages.append({
            "role": "assistant",
            "content": message.get("content") or "",
            **({"tool_calls": appels} if appels else {}),
        })

        if not appels:
            resultat.texte = (message.get("content") or "").strip()
            if not resultat.texte and not resultat.dossier and not resultat.refus:
                resultat.texte = (
                    "Je n'ai pas trouve de quoi te repondre. Donne-moi un nom de "
                    "client ou un numero de chassis."
                )
            break

        for appel in appels:
            fonction = appel.get("function") or {}
            nom = fonction.get("name") or ""
            try:
                arguments = json.loads(fonction.get("arguments") or "{}")
            except ValueError:
                arguments = {}

            sortie = _executer(nom, arguments, demandeur, resultat)
            messages.append({
                "role": "tool",
                "tool_call_id": appel.get("id"),
                "content": json.dumps(sortie, ensure_ascii=False),
            })
    else:
        resultat.texte = (
            "Je tourne en rond sur cette demande. Donne-moi directement un nom "
            "de client ou un numero de chassis."
        )

    # On ne garde que les tours utilisateur/assistant dans l'historique : les
    # appels d'outils d'une demande passee n'aident pas la suivante et
    # gonfleraient le cout a chaque message.
    #
    # Le contenu assistant doit rester un FAIT. Un texte bouche-trou du genre
    # « (carte envoyee) » se retrouve dans le contexte du tour suivant, et le
    # modele le recopie telle quelle comme s'il s'agissait d'une reponse valable
    # — constate le 26/11/2026.
    historique.append({"role": "user", "content": demande})
    historique.append({"role": "assistant", "content": _resume(resultat)})
    del historique[:-8]

    return resultat


def _resume(resultat):
    """Resume factuel du tour, pour que « et pour l'autre ? » garde le fil."""
    if resultat.dossier:
        d = resultat.dossier
        etat = (
            "facture {} emissible".format(d.get("numeroFactureMaterielle"))
            if d.get("pret")
            else "facture non emissible"
        )
        bloquants = [
            c.get("libelle")
            for c in (d.get("controles") or [])
            if c.get("bloquant") and not c.get("ok")
        ]
        if bloquants:
            etat += " (bloque : {})".format(", ".join(bloquants))
        return "Dossier {} — {} : {}.".format(
            d.get("pickingId"), d.get("client"), etat
        )
    if resultat.complements:
        return "Carte grise / assurance / entretien rendus pour {}.".format(
            resultat.complements.get("client")
        )
    if resultat.paiements:
        return "Paiements rendus pour {} : {} encaisse.".format(
            resultat.paiements.get("client"), resultat.paiements.get("totalEncaisse")
        )
    if resultat.attente:
        return "Liste des dossiers bloques rendue : {} au total.".format(
            resultat.attente.get("nombre")
        )
    if resultat.refus:
        return "Demande refusee : {}.".format(resultat.refus.get("erreur"))
    return resultat.texte or "Aucun dossier identifie."
