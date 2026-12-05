import { NextResponse } from "next/server";
import { controlerDossier } from "@/lib/controles";
import { lancerAction, posterMessage, OdooIndisponible, OdooErreur } from "@/lib/odoo";
import { lienPdf } from "@/lib/rapport";

/**
 * Jamais de cache ni de prerendu : cette route lit Odoo en direct.
 *
 * Sans cette ligne, Next considere qu'une route `GET()` sans parametre est
 * statique et l'EXECUTE pendant le build — ou Odoo est injoignable. C'est ce
 * qui a fait echouer le build du 05/12/2026 sur « Collecting page data ».
 */
export const dynamic = "force-dynamic";

/**
 * Attribue le numero de facture materielle s'il manque, puis rend le lien du PDF.
 *
 *   POST /api/facture/151
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *   Corps (optionnel) : { "demandeur": "William TCHEKOULONG (Lark)" }
 *
 * L'attribution passe UNIQUEMENT par l'action serveur Odoo 1288, qui tire de la
 * sequence `delivery.facture.materielle` de facon atomique. On n'ecrit jamais le
 * champ a la main : le 24/11/2026, un calcul « plus grand numero + 1 » a cree
 * deux doublons parce que le compteur de la sequence lui etait invisible.
 *
 * Deux garde-fous :
 *  - on REFUSE si un controle bloquant autre que le numero est en echec, pour ne
 *    pas bruler un numero sur un transfert annule ou sans chassis (c'est ainsi
 *    que FACT/MAT 260073 a ete perdu) ;
 *  - l'action elle-meme ne fait rien si un numero existe deja, donc un double
 *    appel est sans consequence.
 */

/** Action serveur Odoo « Creer Code de Facture Materielle ». */
const ACTION_NUMERO = 1288;

export async function POST(
  requete: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const pickingId = Number.parseInt(id, 10);

  if (!Number.isFinite(pickingId)) {
    return NextResponse.json({ erreur: "Identifiant de transfert invalide" }, { status: 400 });
  }

  let demandeur = "";
  try {
    const corps = await requete.json();
    if (corps && typeof corps.demandeur === "string") demandeur = corps.demandeur.trim();
  } catch {
    // Corps absent ou illisible : on continue sans nom de demandeur.
  }

  try {
    let dossier = await controlerDossier(pickingId);
    if (!dossier) {
      return NextResponse.json({ erreur: "Transfert introuvable" }, { status: 404 });
    }

    // Tout ce qui bloque SAUF l'absence de numero — c'est justement ce qu'on vient corriger.
    const autresBlocages = dossier.controles.filter(
      (c) => c.bloquant && !c.ok && c.cle !== "numero"
    );
    if (autresBlocages.length > 0) {
      return NextResponse.json(
        {
          erreur: "Le dossier n'est pas emissible",
          bloquants: autresBlocages.map((c) => ({
            libelle: c.libelle,
            detail: c.detail,
            quoiFaire: c.quoiFaire ?? null,
          })),
        },
        { status: 409 }
      );
    }

    // Un numero deja present et unique : rien a faire, on rend le lien.
    const controleNumero = dossier.controles.find((c) => c.cle === "numero");
    if (controleNumero && !controleNumero.ok && dossier.numeroFactureMaterielle) {
      // Numero present mais en DOUBLON : surtout ne pas en tirer un nouveau
      // par-dessus. Il faut d'abord vider le champ, et c'est une decision humaine.
      return NextResponse.json(
        {
          erreur: "Numero en doublon",
          detail: controleNumero.detail,
          quoiFaire: controleNumero.quoiFaire ?? null,
        },
        { status: 409 }
      );
    }

    let attribue = false;
    if (!dossier.numeroFactureMaterielle) {
      await lancerAction(ACTION_NUMERO, "stock.picking", pickingId);
      attribue = true;

      // On relit : le numero vient de la sequence, l'app ne le devine pas.
      dossier = await controlerDossier(pickingId);
      if (!dossier?.numeroFactureMaterielle) {
        return NextResponse.json(
          {
            erreur:
              "L'action Odoo n'a pas attribue de numero. Verifie la sequence " +
              "delivery.facture.materielle et les droits du compte.",
          },
          { status: 502 }
        );
      }

      if (demandeur) {
        // Trace de qui a demande. Si le chatter refuse, on ne perd pas le numero
        // pour autant : l'attribution est deja faite et c'est l'essentiel.
        try {
          // Odoo echappe le HTML du corps (verifie le 26/11/2026 : des balises
          // <b> ressortaient en &lt;b&gt;). On envoie donc du texte simple, et
          // c'est Odoo qui se charge de l'echappement — pas la peine de le
          // faire deux fois.
          await posterMessage(
            "stock.picking",
            pickingId,
            `Numero de facture materielle ${dossier.numeroFactureMaterielle} ` +
              `attribue a la demande de ${demandeur}.`
          );
        } catch {
          // Volontairement silencieux cote appelant.
        }
      }
    }

    return NextResponse.json({
      pickingId,
      numero: dossier.numeroFactureMaterielle,
      attribue,
      client: dossier.client,
      vehicule: dossier.vehicule,
      chassis: dossier.chassis,
      livreLe: dossier.livreLe,
      lienPdf: lienPdf(pickingId),
    });
  } catch (e) {
    if (e instanceof OdooIndisponible) {
      return NextResponse.json(
        { erreur: "Odoo injoignable", raison: e.raison, reessayer: true },
        { status: 503 }
      );
    }
    if (e instanceof OdooErreur) {
      return NextResponse.json({ erreur: e.message }, { status: 502 });
    }
    return NextResponse.json(
      { erreur: e instanceof Error ? e.message : "Erreur inconnue" },
      { status: 500 }
    );
  }
}
