/**
 * Paiements d'un client.
 *
 * Extrait de la page de fiche pour que l'API du bot et l'ecran web partagent la
 * MEME lecture. La lecon du 27/11/2026 : la liste et la fiche avaient chacune
 * leur version de « c'est pret », et elles se contredisaient en production.
 *
 * On lit TOUS les paiements du client, toutes commandes confondues : chez Alpha
 * Motors un client achete souvent plusieurs vehicules, et les versements ne
 * sont pas toujours lettres sur la bonne facture.
 */

import { lire, nomDe, formaterDate, type Lien } from "./odoo";
import { MODE_DEMO, paiementsDemo } from "./demo";

export type Paiement = {
  reference: string;
  date: string;
  montant: number;
  journal: string;
  /** false = encaisse mais pas encore affecte a une facture. */
  lettre: boolean;
};

type PaiementOdoo = {
  name: string;
  date: string | false;
  amount: number;
  journal_id: Lien;
  is_reconciled: boolean;
};

export async function chargerPaiements(
  clientId: number | null,
  pickingId?: number
): Promise<Paiement[]> {
  if (MODE_DEMO) {
    return paiementsDemo(pickingId ?? 0).map((p) => ({
      reference: p.name,
      date: p.date,
      montant: p.amount,
      journal: p.journal,
      lettre: p.lettre,
    }));
  }

  if (!clientId) return [];

  const brut = await lire<PaiementOdoo>(
    "account.payment",
    [["partner_id", "=", clientId]],
    ["name", "date", "amount", "journal_id", "is_reconciled"],
    { limit: 40, order: "date asc" }
  );

  return brut.map((p) => ({
    reference: p.name,
    date: formaterDate(p.date),
    montant: p.amount,
    // « Cash » est le libelle du journal Odoo ; personne ne dit ca au guichet.
    journal: nomDe(p.journal_id) === "Cash" ? "Especes" : nomDe(p.journal_id),
    lettre: p.is_reconciled,
  }));
}

/** Total reellement affecte a des factures. */
export const totalEncaisse = (paiements: Paiement[]): number =>
  paiements.filter((p) => p.lettre).reduce((s, p) => s + p.montant, 0);
