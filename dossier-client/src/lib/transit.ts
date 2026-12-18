/**
 * Le transit maritime, lu depuis Odoo.
 *
 * Le module `x_dossier_transit_bl` existe depuis longtemps et il est alimente :
 * 17 dossiers, avec le transporteur, les quatre dates du parcours, les chassis
 * rattaches et, sur huit d'entre eux, un identifiant ShipsGo. On ne redemande
 * donc RIEN de tout cela a la saisie — ce serait creer deux moteurs qui
 * divergeraient, exactement le probleme documente en novembre entre la liste
 * et la fiche des factures materielles.
 *
 * Point important de modelisation, qu'Odoo avait vu avant nous : le transit se
 * suit PAR CONNAISSEMENT, pas par commande. Un conteneur porte plusieurs
 * vehicules de clients differents — NGP3586020 en porte quatre, MEDUK7757678
 * en porte trois.
 *
 * Le lien BL → commande se DEDUIT et ne se stocke pas :
 *   dossier BL → lots → lignes de mouvement → bon de livraison → commande.
 * Tout existe deja. Le lien suit alors la realite physique et ne peut pas se
 * desynchroniser. Sa limite est connue : il ne dit rien tant que le chassis
 * n'est pas affecte, c'est-a-dire pendant la periode ou le client s'inquiete.
 * C'est ce manque que la declaration viendra combler, cote plateforme.
 */

import { lire, idDe, nomDe, formaterDate, type Lien } from "./odoo";
import { lireRest, ecrireRest, baseConfiguree } from "./base";

/** Les six statuts de `x_statut_transit`, dans l'ordre du parcours. */
export type StatutTransit =
  | "Fabriquée"
  | "Au port en Chine"
  | "En Navire"
  | "Au Port de Kribi"
  | "Disponible"
  | "Livrée";

/**
 * Correspondance entre le vocabulaire d'Odoo et les douze etapes du
 * protocole de suivi client.
 *
 * Les etapes 3 et 4 — tropicalisation et controle technique chinois — n'ont
 * pas d'equivalent dans Odoo : elles se situent entre « Fabriquee » et « Au
 * port en Chine » et restent a la saisie.
 */
const ETAPE_PAR_STATUT: Record<StatutTransit, number> = {
  "Fabriquée": 2,
  "Au port en Chine": 5,
  "En Navire": 7,
  "Au Port de Kribi": 8,
  "Disponible": 9,
  "Livrée": 12,
};

export type DossierBL = {
  id: number;
  /** Le numero de connaissement : MEDUK7757678, CHN3280831… */
  bl: string;
  conteneur: string;
  transporteur: string;
  statut: string;
  /** L'etape du protocole deduite du statut, ou null si le statut est vide. */
  etape: number | null;
  departChine: string;
  eta: string;
  arriveeCameroun: string;
  sortiePort: string;
  documentsOk: boolean;
  shipsgoId: string;
  /** Les chassis du conteneur, tels que rattaches dans Odoo. */
  chassis: string[];
  /** Les commandes DEDUITES, via les bons de livraison des chassis. */
  commandes: string[];
  /** Les clients deduits par le meme chemin. */
  clients: string[];
  /**
   * Les commandes DECLAREES dans notre base, avant affectation des chassis.
   * Une intention, pas un fait : voir `ecarts`.
   */
  declarees: string[];
  /**
   * Les commandes declarees que la deduction Odoo contredit — declarees sur ce
   * connaissement, mais livrees depuis un autre. On les montre au lieu de les
   * masquer : c'est le signal qu'une affectation a change en route.
   */
  ecarts: string[];
  /**
   * Par quel chemin ce dossier a ete trouve pour la commande consultee.
   * Affiche a l'ecran : l'utilisateur doit savoir s'il lit un fait ou une
   * intention.
   */
  origine: "deduction" | "declaration";
};

/** Une declaration de rattachement, telle que saisie. */
export type Declaration = {
  id: number;
  bl: string;
  commande: string;
  note: string | null;
  saisiPar: string | null;
  creeLe: string;
};

type DossierOdoo = {
  id: number;
  x_name: string;
  x_conteneur: string | false;
  x_studio_transporteur: string | false;
  x_statut_transit: string | false;
  x_date_depart_chine: string | false;
  x_estimated_time_arrival: string | false;
  x_date_arrivee_cameroun: string | false;
  x_date_sortie_port: string | false;
  x_docs_transit: boolean;
  x_shipsgo_shipment_id: string | false;
  x_numeros_de_chassis: number[];
};

const CHAMPS = [
  "x_name", "x_conteneur", "x_studio_transporteur", "x_statut_transit",
  "x_date_depart_chine", "x_estimated_time_arrival", "x_date_arrivee_cameroun",
  "x_date_sortie_port", "x_docs_transit", "x_shipsgo_shipment_id",
  "x_numeros_de_chassis",
];

const texte = (v: string | false): string => (typeof v === "string" ? v.trim() : "");

/**
 * Resout, pour un ensemble de lots, le bon de livraison puis la commande.
 *
 * Mesure du 18/12/2026 : 23 des 47 chassis rattaches aux dossiers BL
 * remontent jusqu'a un bon de livraison. Les autres n'en ont pas encore, et
 * c'est normal — un vehicule au port n'est pas forcement affecte.
 */
async function resoudreParLots(idsLot: number[]): Promise<
  Map<number, { commande: string; client: string }>
> {
  const parLot = new Map<number, { commande: string; client: string }>();
  if (idsLot.length === 0) return parLot;

  const lignes = await lire<{ lot_id: Lien; picking_id: Lien }>(
    "stock.move.line",
    [["lot_id", "in", idsLot], ["picking_id", "!=", false]],
    ["lot_id", "picking_id"],
    { limit: 500 }
  );
  if (lignes.length === 0) return parLot;

  const idsPicking = [
    ...new Set(
      lignes.map((l) => idDe(l.picking_id)).filter((x): x is number => x !== null)
    ),
  ];
  const pickings = await lire<{ id: number; sale_id: Lien; partner_id: Lien }>(
    "stock.picking",
    [["id", "in", idsPicking]],
    ["sale_id", "partner_id"],
    { limit: 500 }
  );
  const parPicking = new Map(
    pickings.map((p) => [p.id, { commande: nomDe(p.sale_id), client: nomDe(p.partner_id) }])
  );

  for (const l of lignes) {
    const lot = idDe(l.lot_id);
    const picking = idDe(l.picking_id);
    if (lot === null || picking === null) continue;
    const trouve = parPicking.get(picking);
    if (trouve && !parLot.has(lot)) parLot.set(lot, trouve);
  }
  return parLot;
}

type LigneDeclaration = {
  id: number;
  bl: string;
  commande: string;
  note: string | null;
  saisi_par: string | null;
  cree_le: string;
};

/**
 * Les declarations, groupees par connaissement.
 *
 * Tolerante a la panne : si notre base ne repond pas, on rend une table vide
 * plutot que de faire tomber la page. La deduction Odoo, elle, tient toujours
 * debout — c'est tout l'interet de ne pas avoir mis le socle dans Supabase.
 *
 * En revanche on ne masque PAS une base non configuree : `declarationsLisibles`
 * le dit aux pages, qui l'affichent.
 */
async function declarationsParBL(bls?: string[]): Promise<Map<string, string[]>> {
  const par = new Map<string, string[]>();
  try {
    const filtre = bls && bls.length > 0
      ? `&bl=in.(${bls.map((b) => `"${b.replace(/"/g, "")}"`).join(",")})`
      : "";
    const lignes = await lireRest<LigneDeclaration>(
      `alpha_transit_declaration?select=bl,commande&order=commande${filtre}&limit=1000`
    );
    for (const l of lignes) {
      const liste = par.get(l.bl) ?? [];
      if (!liste.includes(l.commande)) liste.push(l.commande);
      par.set(l.bl, liste);
    }
  } catch {
    return par;
  }
  return par;
}

function construire(
  d: DossierOdoo,
  nomsLot: Map<number, string>,
  resolus: Map<number, { commande: string; client: string }>,
  declarees: string[] = []
): DossierBL {
  const statut = texte(d.x_statut_transit);
  const chassis = d.x_numeros_de_chassis
    .map((id) => nomsLot.get(id) ?? "")
    .filter(Boolean);

  const commandes = new Set<string>();
  const clients = new Set<string>();
  for (const id of d.x_numeros_de_chassis) {
    const r = resolus.get(id);
    if (!r) continue;
    if (r.commande) commandes.add(r.commande);
    if (r.client) clients.add(r.client);
  }

  return {
    id: d.id,
    bl: texte(d.x_name),
    conteneur: texte(d.x_conteneur),
    transporteur: texte(d.x_studio_transporteur),
    statut,
    etape: (ETAPE_PAR_STATUT as Record<string, number>)[statut] ?? null,
    departChine: d.x_date_depart_chine ? formaterDate(d.x_date_depart_chine) : "",
    eta: d.x_estimated_time_arrival ? formaterDate(d.x_estimated_time_arrival) : "",
    arriveeCameroun: d.x_date_arrivee_cameroun
      ? formaterDate(d.x_date_arrivee_cameroun) : "",
    sortiePort: d.x_date_sortie_port ? formaterDate(d.x_date_sortie_port) : "",
    documentsOk: Boolean(d.x_docs_transit),
    shipsgoId: texte(d.x_shipsgo_shipment_id),
    chassis,
    commandes: [...commandes],
    clients: [...clients],
    declarees,
    /**
     * Un ecart n'est signale que si la deduction a effectivement parle pour ce
     * connaissement. Quand elle se tait — conteneur en mer, chassis non
     * affectes — une declaration seule n'est pas une contradiction.
     */
    ecarts:
      commandes.size > 0
        ? declarees.filter((c) => !commandes.has(c))
        : [],
    origine: "deduction",
  };
}

async function nomsDesLots(ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const lots = await lire<{ id: number; name: string }>(
    "stock.lot", [["id", "in", ids]], ["name"], { limit: 500 }
  );
  return new Map(lots.map((l) => [l.id, l.name]));
}

/** Tous les dossiers de transit, avec leurs commandes deduites. */
export async function dossiersBL(): Promise<DossierBL[]> {
  const dossiers = await lire<DossierOdoo>(
    "x_dossier_transit_bl", [], CHAMPS, { limit: 200, order: "id desc" }
  );
  const idsLot = [...new Set(dossiers.flatMap((d) => d.x_numeros_de_chassis))];
  const [noms, resolus, declarations] = await Promise.all([
    nomsDesLots(idsLot),
    resoudreParLots(idsLot),
    declarationsParBL(),
  ]);
  return dossiers.map((d) =>
    construire(d, noms, resolus, declarations.get(texte(d.x_name)) ?? [])
  );
}

/**
 * Un dossier precis, par son numero de connaissement.
 *
 * Se rabat sur la declaration quand Odoo ignore le connaissement : 18 des 37
 * numeros du tableur sont dans ce cas, et repondre « aucun dossier » alors
 * qu'on sait quelles commandes voyagent dessus serait mentir par omission.
 */
export async function dossierParBL(bl: string): Promise<DossierBL | null> {
  const nom = bl.trim();
  const [d] = await lire<DossierOdoo>(
    "x_dossier_transit_bl", [["x_name", "=", nom]], CHAMPS, { limit: 1 }
  );
  if (!d) {
    const commandes = await declarationsDuBL(nom);
    return commandes.length > 0 ? dossierDeclare(nom, commandes) : null;
  }
  const [noms, resolus, declarations] = await Promise.all([
    nomsDesLots(d.x_numeros_de_chassis),
    resoudreParLots(d.x_numeros_de_chassis),
    declarationsParBL([texte(d.x_name)]),
  ]);
  return construire(d, noms, resolus, declarations.get(texte(d.x_name)) ?? []);
}

/**
 * Le transit d'une commande, par deduction.
 *
 * Chemin inverse : commande → bons de livraison → lots → dossier BL. On ne
 * passe pas par un champ stocke, donc le resultat ne peut pas etre perime.
 * Rend null tant que le vehicule n'est pas affecte — c'est la limite assumee
 * de la deduction, et ce que la declaration cote plateforme viendra combler.
 */
async function transitDeduit(commande: string): Promise<DossierBL | null> {
  const nom = commande.trim();
  if (!nom) return null;

  const pickings = await lire<{ id: number; move_ids: number[] }>(
    "stock.picking", [["sale_id.name", "=", nom]], ["move_ids"], { limit: 20 }
  );
  const idsMove = pickings.flatMap((p) => p.move_ids);
  if (idsMove.length === 0) return null;

  const lignes = await lire<{ lot_id: Lien }>(
    "stock.move.line",
    [["move_id", "in", idsMove], ["lot_id", "!=", false]],
    ["lot_id"],
    { limit: 50 }
  );
  const idsLot = lignes
    .map((l) => idDe(l.lot_id))
    .filter((x): x is number => x !== null);
  if (idsLot.length === 0) return null;

  const dossiers = await lire<DossierOdoo>(
    "x_dossier_transit_bl",
    [["x_numeros_de_chassis", "in", idsLot]],
    CHAMPS,
    { limit: 5 }
  );
  if (dossiers.length === 0) return null;

  const d = dossiers[0];
  const [noms, resolus, declarations] = await Promise.all([
    nomsDesLots(d.x_numeros_de_chassis),
    resoudreParLots(d.x_numeros_de_chassis),
    declarationsParBL([texte(d.x_name)]),
  ]);
  return construire(d, noms, resolus, declarations.get(texte(d.x_name)) ?? []);
}

/**
 * Le transit d'une commande.
 *
 * On tente d'abord la deduction, parce qu'elle dit la verite physique. Si elle
 * se tait — chassis pas encore affecte, bon de livraison pas encore cree — on
 * se rabat sur la declaration saisie dans notre base. C'est exactement le trou
 * qu'Odoo laisse et que cette plateforme existe pour combler.
 */
export async function transitDeLaCommande(commande: string): Promise<DossierBL | null> {
  const nom = commande.trim();
  if (!nom) return null;

  const deduit = await transitDeduit(nom);
  if (deduit) return deduit;

  let declarations: Declaration[];
  try {
    declarations = await declarationsDeLaCommande(nom);
  } catch {
    return null;
  }
  if (declarations.length === 0) return null;

  const dossier = await dossierParBL(declarations[0].bl);
  return dossier ? { ...dossier, origine: "declaration" } : null;
}

/** Les commandes declarees sur un connaissement. */
async function declarationsDuBL(bl: string): Promise<string[]> {
  if (!baseConfiguree()) return [];
  try {
    const lignes = await lireRest<LigneDeclaration>(
      `alpha_transit_declaration?bl=eq.${encodeURIComponent(bl)}` +
      "&select=commande&order=commande&limit=200"
    );
    return [...new Set(lignes.map((l) => l.commande))];
  } catch {
    return [];
  }
}

/**
 * Un dossier reduit a ce que la declaration contient, sans dossier Odoo.
 *
 * Les taire reviendrait a renvoyer l'agent vers son tableur — c'est
 * precisement ce que cette plateforme existe pour eviter. On rend donc ce
 * qu'on sait, meme si on ne sait qu'un numero et des commandes.
 */
function dossierDeclare(bl: string, commandes: string[]): DossierBL {
  return {
    id: 0,
    bl,
    conteneur: "",
    transporteur: "",
    statut: "",
    etape: null,
    departChine: "",
    eta: "",
    arriveeCameroun: "",
    sortiePort: "",
    documentsOk: false,
    shipsgoId: "",
    chassis: [],
    commandes: [],
    clients: [],
    declarees: commandes,
    ecarts: [],
    origine: "declaration",
  };
}

/**
 * Les connaissements declares chez nous dont Odoo n'a aucun dossier.
 *
 * Ce n'est pas une anomalie a corriger en silence : c'est la mesure de ce que
 * le tableur savait et qu'Odoo ignorait.
 */
export async function connaissementsHorsOdoo(): Promise<
  { bl: string; commandes: string[] }[]
> {
  let lignes: LigneDeclaration[];
  try {
    lignes = await lireRest<LigneDeclaration>(
      "alpha_transit_declaration?select=bl,commande&order=bl&limit=1000"
    );
  } catch {
    return [];
  }
  const declares = new Map<string, string[]>();
  for (const l of lignes) {
    const liste = declares.get(l.bl) ?? [];
    if (!liste.includes(l.commande)) liste.push(l.commande);
    declares.set(l.bl, liste);
  }
  if (declares.size === 0) return [];

  const connus = await lire<{ x_name: string }>(
    "x_dossier_transit_bl",
    [["x_name", "in", [...declares.keys()]]],
    ["x_name"],
    { limit: 500 }
  );
  const nomsConnus = new Set(connus.map((d) => texte(d.x_name)));

  return [...declares.entries()]
    .filter(([bl]) => !nomsConnus.has(bl))
    .map(([bl, commandes]) => ({ bl, commandes }));
}

/** Les declarations portant sur une commande. */
export async function declarationsDeLaCommande(
  commande: string
): Promise<Declaration[]> {
  const lignes = await lireRest<LigneDeclaration>(
    `alpha_transit_declaration?commande=eq.${encodeURIComponent(commande.trim())}` +
    `&select=id,bl,commande,note,saisi_par,cree_le&order=cree_le.desc`
  );
  return lignes.map((l) => ({
    id: l.id,
    bl: l.bl,
    commande: l.commande,
    note: l.note,
    saisiPar: l.saisi_par,
    creeLe: l.cree_le,
  }));
}

/**
 * Declarer qu'une commande voyage sur un connaissement.
 *
 * Redeclarer la meme paire est sans effet — la contrainte d'unicite est
 * resolue en fusion. Cela evite qu'un double clic ne devienne une erreur
 * rouge devant un agent qui a bien fait son travail.
 */
export async function declarerRattachement(entree: {
  bl: string;
  commande: string;
  note?: string;
  saisiPar?: string;
}): Promise<void> {
  const bl = entree.bl.trim();
  const commande = entree.commande.trim();
  if (!bl) throw new Error("Le numero de connaissement est obligatoire.");
  if (!commande) throw new Error("Le numero de commande est obligatoire.");

  await ecrireRest(
    "alpha_transit_declaration",
    {
      bl,
      commande,
      note: entree.note?.trim() || null,
      saisi_par: entree.saisiPar?.trim() || null,
    },
    { surConflit: "bl,commande" }
  );
}

/**
 * Les declarations sont-elles lisibles ?
 *
 * Rend la raison quand elles ne le sont pas, pour que la page distingue « rien
 * n'est declare » de « on ne peut pas savoir ce qui est declare ».
 */
export async function declarationsLisibles(): Promise<string | null> {
  if (!baseConfiguree()) {
    return "SUPABASE_URL et SUPABASE_KEY ne sont pas definis sur ce service : "
      + "les rattachements declares ne peuvent pas etre lus.";
  }
  try {
    await lireRest<LigneDeclaration>("alpha_transit_declaration?select=bl&limit=1");
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "notre base ne repond pas";
  }
}

/** Le libelle de l'etape du protocole correspondant a un statut Odoo. */
export function etapeDuStatut(statut: string): number | null {
  return (ETAPE_PAR_STATUT as Record<string, number>)[statut] ?? null;
}
