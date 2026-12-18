"use server";

import { revalidatePath } from "next/cache";
import { declarerRattachement } from "@/lib/transit";

export type Resultat = { erreur: string | null; succes?: string };

/**
 * Declarer qu'une commande voyage sur un connaissement.
 *
 * N'ecrit QUE dans notre base. Odoo reste en lecture seule depuis cette
 * application — regle posee apres l'incident des numeros FACT/MAT de novembre,
 * et aucune exception ne lui a ete faite depuis.
 */
export async function posterRattachement(
  _precedent: Resultat,
  donnees: FormData
): Promise<Resultat> {
  const bl = String(donnees.get("bl") ?? "");
  const commande = String(donnees.get("commande") ?? "");

  try {
    await declarerRattachement({
      bl,
      commande,
      note: String(donnees.get("note") ?? ""),
      saisiPar: String(donnees.get("saisi_par") ?? ""),
    });
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Erreur inconnue" };
  }

  revalidatePath("/transit");
  revalidatePath(`/transit/${encodeURIComponent(bl.trim())}`);
  revalidatePath(`/suivi/${encodeURIComponent(commande.trim())}`);
  return { erreur: null, succes: `${commande.trim()} rattachee a ${bl.trim()}.` };
}
