import { NextResponse } from "next/server";
import { controlerDossier } from "@/lib/controles";
import { chargerComplements } from "@/lib/complements";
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
 * Carte grise, assurance et entretien d'un dossier.
 *
 *   GET /api/complements/151
 *   En-tete : X-Jeton-Bot: <BOT_TOKEN>
 *
 * Meme lecture que l'ecran web (chargerComplements) : aucune logique dupliquee.
 * Les trois blocs ont chacun leur erreur propre — chez Alpha Motors un modele
 * peut etre injoignable sans que les autres le soient.
 *
 * La carte grise vient de `x_carte_grise` (modele Studio, 13 dossiers reels) et
 * non de `dossier.carte.grise`, qui est installe mais vide.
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

    const extra = await chargerComplements(pickingId, dossier.chassis, dossier.clientId);
    const derniere = extra.sav.find((i) => !i.nonRemplie) ?? null;

    return NextResponse.json({
      pickingId,
      client: dossier.client,
      vehicule: dossier.vehicule,
      chassis: dossier.chassis,

      carteGrise: extra.carteGrise,
      carteGriseErreur: extra.carteGriseErreur,

      assurance: extra.vehicule
        ? {
            debut: extra.vehicule.dateAssurance,
            fin: extra.vehicule.dateFinAssurance,
            numeroCertificat: extra.vehicule.numeroCertificat,
            dateCertificat: extra.vehicule.dateCertificat,
          }
        : null,
      vehiculeErreur: extra.vehiculeErreur,

      entretien: derniere
        ? {
            date: derniere.date,
            type: derniere.type,
            kilometrage: derniere.kilometrage,
            prochaineVidange: derniere.prochaineVidange,
            typeHuile: derniere.typeHuile,
            responsable: derniere.responsable,
          }
        : null,
      /** Fiches SAV creees mais jamais remplies — elles existent et faussent les comptages. */
      interventionsNonRemplies: extra.sav.filter((i) => i.nonRemplie).length,
      savErreur: extra.savErreur,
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
