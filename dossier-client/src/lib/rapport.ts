/**
 * Lien de telechargement de la facture materielle.
 *
 * On ne proxifie PAS le PDF : on pointe directement sur le rapport Odoo. La
 * personne est deja connectee a Odoo dans son navigateur, donc le fichier
 * s'ouvre avec sa propre session — aucun identifiant Odoo ne vit dans cette
 * app pour cet usage, et le document est l'original, pas une copie.
 *
 * Si elle n'est pas connectee, Odoo affiche son ecran de connexion puis la
 * renvoie sur le PDF.
 */

/** Rapport Studio « Transfert Rapport » (ir.actions.report id 1287). */
export const NOM_RAPPORT =
  "studio_customization.studio_report_docume_5186309a-8879-41ce-807c-a611eeaa5e05";

export function lienPdf(pickingId: number): string {
  const base = (process.env.ODOO_URL ?? "").replace(/\/+$/, "");
  return `${base}/report/pdf/${NOM_RAPPORT}/${pickingId}`;
}

/** Lien vers le transfert dans Odoo, pour les corrections a faire a la main. */
export function lienTransfert(pickingId: number): string {
  const base = (process.env.ODOO_URL ?? "").replace(/\/+$/, "");
  return `${base}/odoo/action-stock.action_picking_tree_all/${pickingId}`;
}
