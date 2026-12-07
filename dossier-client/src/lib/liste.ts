/**
 * Liste des dossiers, avec un badge leger.
 *
 * On ne fait PAS tourner le moteur de controle complet sur chaque ligne : ca
 * ferait une dizaine d'appels RPC par dossier. Ici trois appels suffisent pour
 * toute la page (transferts, mouvements, factures) ; le controle detaille est
 * reserve a la fiche.
 */

import { lire, idDe, nomDe, formaterDate, chassisParMouvement, estReparation,
  type Lien } from "./odoo";
import { libelleEtat } from "./controles";
import { MODE_DEMO, listerDemo } from "./demo";

export type LigneListe = {
  pickingId: number;
  reference: string;
  etat: string;
  annule: boolean;
  client: string;
  commande: string;
  vehicule: string;
  chassis: string;
  numero: string;
  soldeRestant: number | null;
  /** Date de remise au client. Vide si le transfert n'est pas valide. */
  livreLe: string;
  /** Ce qui bloque, en version courte. Vide = rien ne bloque. */
  manques: string[];
};

type MoveListe = {
  id: number;
  picking_id: Lien;
  product_id: Lien;
  x_numero_serie: string | false;
  sale_line_id: Lien;
  has_tracking: string | false;
};

type Picking = {
  id: number;
  name: string;
  state: string;
  partner_id: Lien;
  sale_id: Lien;
  x_studio_numero_facture_materielle: string | false;
  date_done: string | false;
  move_ids: number[];
};

/**
 * Retire les bons de livraison issus d'un devis de reparation (voir
 * `estReparation` dans odoo.ts) : une reparation n'a pas de facture
 * materielle.
 *
 * Le tri se fait APRES la lecture et non dans le domaine Odoo : il n'existe
 * pas d'operateur « ne commence pas par » fiable en domaine, et un
 * `["sale_id.name", "not like", "R"]` exclurait toute commande contenant un R
 * n'importe ou dans son nom.
 */
function sansReparations(pickings: Picking[]): Picking[] {
  return pickings.filter((p) => !estReparation(nomDe(p.sale_id)));
}

/**
 * Numeros de facture materielle portes par PLUSIEURS transferts.
 *
 * Un seul appel pour toute la page. Indispensable : un doublon peut impliquer
 * un transfert absent de la page courante, donc on ne peut pas le detecter en
 * comparant seulement les lignes affichees. Sans ce controle, la liste
 * annoncait « prete » pour un numero en doublon alors que la fiche detaillee
 * disait le contraire — constate le 26/11/2026 sur FACT/MAT 260082.
 */
async function numerosEnDoublon(): Promise<Set<string>> {
  const lignes = await lire<{ x_studio_numero_facture_materielle: string | false }>(
    "stock.picking",
    [["x_studio_numero_facture_materielle", "!=", false]],
    ["x_studio_numero_facture_materielle"],
    { limit: 1000 }
  );
  const compte = new Map<string, number>();
  for (const l of lignes) {
    const v = l.x_studio_numero_facture_materielle;
    if (typeof v !== "string" || !v.trim()) continue;
    compte.set(v, (compte.get(v) ?? 0) + 1);
  }
  return new Set([...compte].filter(([, n]) => n > 1).map(([v]) => v));
}

export async function listerDossiers(recherche: string): Promise<LigneListe[]> {
  if (MODE_DEMO) return listerDemo(recherche);

  const terme = recherche.trim();

  // Les bons de livraison uniquement : c'est le support de la facture materielle.
  const domaine: unknown[] = [["picking_type_id.code", "=", "outgoing"]];

  if (terme) {
    // Recherche sur le client, la reference du transfert, la commande, ou le
    // numero de facture materielle. Le chassis est filtre apres coup, car il
    // vit sur le mouvement et non sur le transfert.
    domaine.push("|", "|", "|",
      ["partner_id.name", "ilike", terme],
      ["name", "ilike", terme],
      ["sale_id.name", "ilike", terme],
      ["x_studio_numero_facture_materielle", "ilike", terme]
    );
  }

  const pickings = sansReparations(await lire<Picking>(
    "stock.picking",
    domaine,
    ["name", "state", "partner_id", "sale_id", "x_studio_numero_facture_materielle", "date_done", "move_ids"],
    { limit: 60, order: "id desc" }
  ));

  if (pickings.length === 0) {
    // Dernier recours : l'utilisateur a peut-etre tape un numero de chassis.
    if (terme.length >= 6) return await parChassis(terme);
    return [];
  }

  const tousLesMoves = pickings.flatMap((p) => p.move_ids);
  const moves = tousLesMoves.length
    ? await lire<MoveListe>(
        "stock.move",
        [["id", "in", tousLesMoves]],
        ["picking_id", "product_id", "x_numero_serie", "sale_line_id", "has_tracking"],
        { limit: 300 }
      )
    : [];

  const commandes = pickings.map((p) => nomDe(p.sale_id)).filter(Boolean);
  const factures = commandes.length
    ? await lire<{ invoice_origin: string | false; amount_residual: number; state: string }>(
        "account.move",
        [["invoice_origin", "in", commandes], ["move_type", "=", "out_invoice"], ["state", "=", "posted"]],
        ["invoice_origin", "amount_residual", "state"],
        { limit: 200 }
      )
    : [];

  const doublons = await numerosEnDoublon();
  const lots = await chassisParMouvement(moves.map((x) => x.id));
  return pickings.map((p) => construire(p, moves, factures, doublons, lots));
}

/**
 * Les bons de livraison PRETS dont la facture materielle ne peut pas sortir.
 *
 * Meme moteur leger que la liste : on ne fait pas tourner les controles
 * complets sur chaque ligne, ce qui ferait une dizaine d'appels RPC par
 * dossier. Les causes relevees ici sont celles qui se voient en trois appels.
 */
export async function listerAttente(): Promise<LigneListe[]> {
  if (MODE_DEMO) return (await listerDemo("")).filter((l) => l.manques.length > 0);

  const pickings = sansReparations(await lire<Picking>(
    "stock.picking",
    [["picking_type_id.code", "=", "outgoing"], ["state", "=", "assigned"]],
    ["name", "state", "partner_id", "sale_id", "x_studio_numero_facture_materielle", "date_done", "move_ids"],
    { limit: 300, order: "id desc" }
  ));
  if (pickings.length === 0) return [];

  const moves = await lire<MoveListe>(
    "stock.move",
    [["id", "in", pickings.flatMap((p) => p.move_ids)]],
    ["picking_id", "product_id", "x_numero_serie", "sale_line_id", "has_tracking"],
    { limit: 900 }
  );
  const commandes = pickings.map((p) => nomDe(p.sale_id)).filter(Boolean);
  const factures = commandes.length
    ? await lire<{ invoice_origin: string | false; amount_residual: number; state: string }>(
        "account.move",
        [["invoice_origin", "in", commandes], ["move_type", "=", "out_invoice"], ["state", "=", "posted"]],
        ["invoice_origin", "amount_residual", "state"],
        { limit: 400 }
      )
    : [];

  const doublons = await numerosEnDoublon();
  const lots = await chassisParMouvement(moves.map((x) => x.id));
  return pickings
    .map((p) => construire(p, moves, factures, doublons, lots))
    .filter((l) => l.manques.length > 0);
}

async function parChassis(chassis: string): Promise<LigneListe[]> {
  // On cherche d'abord dans le LOT (la reference), puis dans le champ texte :
  // certains bons n'ont que l'un des deux.
  const parLot = await lire<{ picking_id: Lien }>(
    "stock.move.line",
    [["lot_id.name", "ilike", chassis], ["picking_id", "!=", false]],
    ["picking_id"],
    { limit: 20 }
  );
  const moves = await lire<{ id: number; picking_id: Lien }>(
    "stock.move",
    [["x_numero_serie", "ilike", chassis], ["picking_id", "!=", false]],
    ["picking_id"],
    { limit: 20 }
  );
  const ids = [...parLot, ...moves]
    .map((m) => idDe(m.picking_id))
    .filter((x): x is number => x !== null);
  if (ids.length === 0) return [];

  const pickings = sansReparations(await lire<Picking>(
    "stock.picking",
    [["id", "in", ids]],
    ["name", "state", "partner_id", "sale_id", "x_studio_numero_facture_materielle", "date_done", "move_ids"],
    { limit: 20 }
  ));
  const detailMoves = await lire<MoveListe>(
    "stock.move",
    [["id", "in", pickings.flatMap((p) => p.move_ids)]],
    ["picking_id", "product_id", "x_numero_serie", "sale_line_id", "has_tracking"],
    { limit: 100 }
  );
  const commandes = pickings.map((p) => nomDe(p.sale_id)).filter(Boolean);
  const factures = commandes.length
    ? await lire<{ invoice_origin: string | false; amount_residual: number; state: string }>(
        "account.move",
        [["invoice_origin", "in", commandes], ["move_type", "=", "out_invoice"], ["state", "=", "posted"]],
        ["invoice_origin", "amount_residual", "state"],
        { limit: 50 }
      )
    : [];
  const doublons = await numerosEnDoublon();
  const lots = await chassisParMouvement(detailMoves.map((x) => x.id));
  return pickings.map((p) => construire(p, detailMoves, factures, doublons, lots));
}

function construire(
  p: Picking,
  moves: MoveListe[],
  factures: { invoice_origin: string | false; amount_residual: number }[],
  doublons: Set<string>,
  lots: Map<number, string>
): LigneListe {
  const miens = moves.filter((m) => idDe(m.picking_id) === p.id);
  // Le vehicule est la ligne a NUMERO DE SERIE, pas la premiere ligne du bon :
  // un bon porte souvent une ligne « Remise » ou une piece en premier, et on
  // lisait alors le mauvais produit. Constate le 27/11/2026 sur AMC/OUT/00130.
  const serialise = miens.filter((m) => m.has_tracking === "serial");
  const vehicule = serialise[0] ?? miens[0];
  const porteUnVehicule = serialise.length > 0;
  // Le lot fait foi ; le champ texte Studio n'est qu'un secours (voir odoo.ts).
  const texteLibre =
    typeof vehicule?.x_numero_serie === "string" ? vehicule.x_numero_serie.trim() : "";
  const chassis = (vehicule ? (lots.get(vehicule.id) ?? "") : "") || texteLibre;
  const numero = typeof p.x_studio_numero_facture_materielle === "string"
    ? p.x_studio_numero_facture_materielle
    : "";

  const nomCommande = nomDe(p.sale_id);
  const mesFactures = factures.filter((f) => f.invoice_origin === nomCommande);
  const solde = mesFactures.length
    ? mesFactures.reduce((s, f) => s + (f.amount_residual ?? 0), 0)
    : null;

  const manques: string[] = [];
  if (p.state === "cancel") manques.push("transfert annule");
  if (!numero) manques.push("numero");
  else if (doublons.has(numero)) manques.push("numero en doublon");
  if (porteUnVehicule && !chassis) manques.push("chassis");
  if (solde === null) manques.push("pas de facture");
  else if (solde > 0) manques.push("solde non encaisse");
  if (vehicule && !Array.isArray(vehicule.sale_line_id)) manques.push("prix non rattache");

  return {
    pickingId: p.id,
    reference: p.name,
    etat: libelleEtat(p.state),
    annule: p.state === "cancel",
    client: nomDe(p.partner_id),
    commande: nomCommande,
    vehicule: vehicule ? nomDe(vehicule.product_id) : "—",
    chassis,
    numero,
    soldeRestant: solde,
    livreLe: p.date_done ? formaterDate(p.date_done) : "",
    manques,
  };
}
