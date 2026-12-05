import { NextResponse } from "next/server";
import { controlerDossier } from "@/lib/controles";
import { chargerPaiements, totalEncaisse } from "@/lib/paiements";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";

/**
 * Jamais de cache ni de prerendu : cette route lit Odoo en direct.
 *
 * Sans cette ligne, Next considere qu'une route `GET()` sans parametre est
 * statique et l'EXECUTE pendant le build — ou Odoo est injoignable. C'est ce
 * qui a fait echouer le build du 05/12/2026 sur « Collecting page data ».
 */
export const dynamic = "force-dynamic";

/**
 * Paiements du client d'un dossier.
 *
 *   GET /api/paiements/151
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *
 * Tous les paiements du client, toutes commandes confondues — c'est ainsi que
 * la responsable SAV les lit, parce qu'un client achete souvent plusieurs
 * vehicules et que les versements ne sont pas toujours lettres au bon endroit.
 */
export async function GET(
  _requete: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const pickingId = Number.parseInt(id, 10);
  if (!Number.isFinite(pickingId)) {
    return NextResponse.json({ erreur: "Identifiant de transfert invalide" }, { status: 400 });
  }

  try {
    const dossier = await controlerDossier(pickingId);
    if (!dossier) {
      return NextResponse.json({ erreur: "Transfert introuvable" }, { status: 404 });
    }

    const paiements = await chargerPaiements(dossier.clientId, pickingId);
    const encaisse = totalEncaisse(paiements);
    const nonAffectes = paiements.filter((p) => !p.lettre);

    return NextResponse.json({
      pickingId,
      client: dossier.client,
      montantFacture: dossier.montant,
      totalEncaisse: encaisse,
      resteAEncaisser:
        dossier.montant !== null ? Math.max(0, dossier.montant - encaisse) : null,
      /** Versements encaisses mais non lettres : ils ne comptent pas dans le solde Odoo. */
      nombreNonAffectes: nonAffectes.length,
      paiements,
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
