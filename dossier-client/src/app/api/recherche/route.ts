import { NextResponse } from "next/server";
import { listerDossiers } from "@/lib/liste";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";

/**
 * Recherche de dossiers, pour le bot Lark.
 *
 *   GET /api/recherche?q=Enow
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *
 * Le bot ne sait pas deviner un identifiant de transfert : il recoit un nom de
 * client, un numero de chassis ou un numero FACT/MAT. Cette route lui rend les
 * correspondances, et il demande ensuite le detail a /api/controles/<id>.
 *
 * Meme moteur que la page web (listerDossiers) — aucune logique dupliquee.
 */
export async function GET(requete: Request) {
  const q = new URL(requete.url).searchParams.get("q")?.trim() ?? "";

  if (!q) {
    return NextResponse.json({ erreur: "Parametre q manquant" }, { status: 400 });
  }

  try {
    const lignes = await listerDossiers(q);
    return NextResponse.json({
      recherche: q,
      nombre: lignes.length,
      resultats: lignes.map((l) => ({
        pickingId: l.pickingId,
        reference: l.reference,
        client: l.client,
        vehicule: l.vehicule,
        chassis: l.chassis,
        numero: l.numero,
        livreLe: l.livreLe,
        prete: l.manques.length === 0,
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
