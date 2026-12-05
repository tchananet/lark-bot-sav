import { NextResponse } from "next/server";
import { controlerDossier, resumer } from "@/lib/controles";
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
 * L'API que le bot Lark appellera.
 *
 *   GET /api/controles/151
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *
 * Retourne le detail des controles plus un resume en une phrase, pretA etre
 * envoye tel quel dans une conversation Lark. Le bot ne reimplemente donc
 * jamais la logique : elle vit dans src/lib/controles.ts, un seul endroit.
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
    return NextResponse.json({ ...dossier, resume: resumer(dossier) });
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
