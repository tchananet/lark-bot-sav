import { NextResponse } from "next/server";
import { listerAttente } from "@/lib/liste";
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
 * Ce qui attend : les bons de livraison PRETS dont la facture materielle ne
 * peut pas sortir, et la raison.
 *
 *   GET /api/attente
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *
 * C'est l'information que personne n'avait : on savait regarder un dossier
 * precis, pas voir ce qui traine. Depuis que l'automatisation Odoo attribue le
 * numero a la mise en Pret, le gros des blocages n'est plus le numero mais le
 * chassis manquant et le solde non encaisse.
 */
export async function GET() {
  try {
    const lignes = await listerAttente();

    // Regroupement par cause, pour pouvoir dire « 13 sans chassis » d'un coup.
    const parCause = new Map<string, number>();
    for (const l of lignes) {
      for (const cause of l.manques) {
        parCause.set(cause, (parCause.get(cause) ?? 0) + 1);
      }
    }

    return NextResponse.json({
      nombre: lignes.length,
      parCause: Object.fromEntries(
        [...parCause].sort((a, b) => b[1] - a[1])
      ),
      resultats: lignes.map((l) => ({
        pickingId: l.pickingId,
        reference: l.reference,
        client: l.client,
        vehicule: l.vehicule,
        chassis: l.chassis,
        numero: l.numero,
        manques: l.manques,
      })),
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
