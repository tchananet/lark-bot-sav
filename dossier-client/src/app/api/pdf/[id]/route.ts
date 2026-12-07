import { NextResponse } from "next/server";
import { controlerDossier } from "@/lib/controles";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";
import { telechargerPdfFacture, nomFichierFacture } from "@/lib/rapportPdf";

/**
 * Jamais de cache ni de prerendu : cette route lit Odoo en direct.
 */
export const dynamic = "force-dynamic";

/**
 * Les OCTETS du PDF de la facture materielle, pour que le bot puisse deposer
 * le fichier dans Lark.
 *
 *   GET /api/pdf/156
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *   Reponse : application/pdf
 *
 * La page web continue d'utiliser un simple lien vers Odoo (rapport.ts) : le
 * navigateur de la personne a sa propre session, inutile de proxifier. Cette
 * route n'existe que pour le bot, qui n'a ni navigateur ni session.
 *
 * On refait tourner les controles AVANT de rendre le fichier. C'est le meme
 * principe que l'attribution du numero : le document ne doit pas sortir d'ici
 * si le dossier n'est pas emissible. Sinon le bot deviendrait le chemin de
 * contournement de toutes les regles que la console fait respecter.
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

    if (!dossier.pret) {
      const bloquants = dossier.controles.filter((c) => c.bloquant && !c.ok);
      return NextResponse.json(
        {
          erreur: "Dossier pas encore emissible",
          reference: dossier.reference,
          client: dossier.client,
          manques: bloquants.map((c) => ({ libelle: c.libelle, detail: c.detail })),
        },
        { status: 409 }
      );
    }

    const octets = await telechargerPdfFacture(pickingId);
    const nom = nomFichierFacture(dossier.numeroFactureMaterielle, pickingId);

    return new NextResponse(Buffer.from(octets), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(octets.length),
        // `attachment` et non `inline` : le bot lit le nom ici pour le
        // transmettre a Lark, et un telechargement direct garde le bon nom.
        "Content-Disposition": `attachment; filename="${nom}"`,
        "Cache-Control": "no-store",
      },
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
