import { NextResponse } from "next/server";
import { chargerClient } from "@/lib/client";
import { chargerPaiements, totalEncaisse } from "@/lib/paiements";
import { documentsDuClient } from "@/lib/documents";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";

/**
 * Jamais de cache ni de prerendu : cette route lit Odoo en direct.
 */
export const dynamic = "force-dynamic";

/**
 * La fiche d'un client, pour le bot et pour tout appel machine.
 *
 *   GET /api/client/17252
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *
 * Rend l'identite, les doublons de fiche, les vehicules regroupes par chassis,
 * les paiements et les documents. Les documents viennent de la source
 * configuree (disque ou Supabase) et disent toujours d'ou ils viennent : une
 * liste vide sans explication ferait croire que le client n'a aucun document.
 */
export async function GET(
  _requete: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const clientId = Number.parseInt(id, 10);

  if (!Number.isFinite(clientId)) {
    return NextResponse.json({ erreur: "Identifiant client invalide" }, { status: 400 });
  }

  try {
    const fiche = await chargerClient(clientId);
    if (!fiche) {
      return NextResponse.json({ erreur: "Client introuvable" }, { status: 404 });
    }

    const paiements = await chargerPaiements(clientId);
    const documents = await documentsDuClient(
      fiche.nom,
      fiche.vehicules.map((v) => v.chassis).filter(Boolean)
    );

    return NextResponse.json({
      ...fiche,
      paiements,
      totalLettre: totalEncaisse(paiements),
      documents,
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
