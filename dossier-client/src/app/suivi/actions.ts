"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { enregistrerEtape, enregistrerContact, SuiviIndisponible } from "@/lib/suivi";

/**
 * Les ecritures du suivi.
 *
 * Elles ne touchent QUE Supabase. Odoo reste en lecture seule — regle posee
 * apres l'incident des numeros FACT/MAT du 24/11/2026, et qui tient toujours.
 *
 * La cle de service ne quitte jamais le serveur : ces fonctions s'executent
 * cote serveur, le navigateur ne voit passer que le formulaire.
 */

const texte = (v: FormDataEntryValue | null): string | undefined => {
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? undefined : s;
};

export type Resultat = { erreur: string | null };

export async function posterEtape(
  _precedent: Resultat,
  donnees: FormData
): Promise<Resultat> {
  const commande = texte(donnees.get("commande"));
  const etape = Number.parseInt(String(donnees.get("etape") ?? ""), 10);

  if (!commande) return { erreur: "Le numero de commande est obligatoire." };
  if (!Number.isInteger(etape)) return { erreur: "Choisis une etape." };

  try {
    await enregistrerEtape({
      commande,
      etape,
      dateEtape: texte(donnees.get("date_etape")),
      chassis: texte(donnees.get("chassis")),
      conteneur: texte(donnees.get("conteneur")),
      note: texte(donnees.get("note")),
      saisiPar: texte(donnees.get("saisi_par")),
    });
  } catch (e) {
    return {
      erreur:
        e instanceof SuiviIndisponible
          ? e.raison
          : e instanceof Error
            ? e.message
            : "Erreur inconnue",
    };
  }

  revalidatePath("/suivi");
  revalidatePath(`/suivi/${encodeURIComponent(commande)}`);
  redirect(`/suivi/${encodeURIComponent(commande)}`);
}

export async function posterContact(
  _precedent: Resultat,
  donnees: FormData
): Promise<Resultat> {
  const commande = texte(donnees.get("commande"));
  if (!commande) return { erreur: "Le numero de commande est obligatoire." };

  const etapeBrute = String(donnees.get("etape") ?? "");
  const etape = Number.parseInt(etapeBrute, 10);

  try {
    await enregistrerContact({
      commande,
      etape: Number.isInteger(etape) ? etape : undefined,
      dateContact: texte(donnees.get("date_contact")),
      canal: texte(donnees.get("canal")),
      resume: texte(donnees.get("resume")),
      saisiPar: texte(donnees.get("saisi_par")),
    });
  } catch (e) {
    return {
      erreur:
        e instanceof SuiviIndisponible
          ? e.raison
          : e instanceof Error
            ? e.message
            : "Erreur inconnue",
    };
  }

  revalidatePath("/suivi");
  revalidatePath(`/suivi/${encodeURIComponent(commande)}`);
  redirect(`/suivi/${encodeURIComponent(commande)}`);
}
