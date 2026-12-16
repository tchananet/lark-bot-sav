/**
 * La fiche d'un CLIENT, et non plus d'un bon de livraison.
 *
 * Tout le reste de cette application part du transfert (`stock.picking`) :
 * c'etait le bon point d'entree pour la facture materielle, ca ne l'est pas
 * pour repondre a « ce client, ou en est-il ? ». Un client d'Alpha Motors
 * achete souvent plusieurs vehicules — INNA NDONG HAIDY en a neuf — et ses
 * versements ne sont pas toujours lettres sur la bonne facture.
 *
 * Le regroupement se fait donc par CHASSIS, parce que c'est la cle qui relie
 * la commande, la livraison, la facture materielle, la carte grise et le SAV.
 * Voir la note « le client d'une intervention SAV vient du lot ».
 */

import {
  lire, idDe, nomDe, formaterDate, chassisParMouvement, estReparation, type Lien,
} from "./odoo";

/** Une autre fiche Odoo qui designe vraisemblablement la meme personne. */
export type Doublon = {
  id: number;
  nom: string;
  /** Ce qui est partage : telephone, mobile ou email. */
  raison: string;
  nbAchats: number;
};

export type VehiculeClient = {
  chassis: string;
  produit: string;
  commande: string;
  /** Montant de la commande, pas de la facture : les deux divergent parfois. */
  montant: number | null;
  pickingId: number;
  reference: string;
  etat: string;
  livreLe: string;
  numeroFactureMaterielle: string;
};

export type FicheClient = {
  id: number;
  nom: string;
  telephone: string;
  mobile: string;
  email: string;
  adresse: string;
  ville: string;
  /** NIU / numero de TVA. */
  nui: string;
  piece: string;
  typePiece: string;
  /** Societe de rattachement, quand la fiche est une personne d'un groupe. */
  societe: string;
  nbAchats: number;
  doublons: Doublon[];
  vehicules: VehiculeClient[];
  /** Total des factures client postees. */
  facture: number;
  /** Total encaisse et lettre. */
  encaisse: number;
  reste: number;
};

type PartnerOdoo = {
  id: number;
  name: string;
  phone: string | false;
  mobile: string | false;
  email: string | false;
  street: string | false;
  city: string | false;
  vat: string | false;
  x_studio_id_no: string | false;
  x_studio_id_type: string | false;
  phone_sanitized: string | false;
  parent_id: Lien;
  customer_rank: number;
};

const CHAMPS_PARTNER = [
  "name", "phone", "mobile", "email", "street", "city", "vat",
  "x_studio_id_no", "x_studio_id_type", "phone_sanitized", "parent_id",
  "customer_rank",
];

const texte = (v: string | false): string => (typeof v === "string" ? v.trim() : "");

/**
 * Deux fiches sont le meme client si elles partagent un numero ou un email.
 *
 * Verifie le 14/12/2026 : « INNA NDONG HAIDY » et « NDONGUE MARCEL » portent
 * le meme fixe, le meme mobile ET le meme email. La seconde n'a jamais servi.
 * Le cas n'est pas isole — « Tchokoualeu » existe en trois exemplaires au meme
 * numero.
 *
 * On compare sur les 9 derniers chiffres : Odoo stocke indifferemment
 * « 650048518 » et « +237 6 50 04 85 18 ».
 */
const neufChiffres = (v: string): string => {
  const chiffres = v.replace(/\D/g, "");
  return chiffres.length >= 9 ? chiffres.slice(-9) : "";
};

async function chercherDoublons(fiche: PartnerOdoo): Promise<Doublon[]> {
  const clauses: unknown[] = [];
  const tel = neufChiffres(texte(fiche.phone));
  const mob = neufChiffres(texte(fiche.mobile));
  const mail = texte(fiche.email).toLowerCase();
  const propre = texte(fiche.phone_sanitized);

  // `phone_sanitized` est le champ qu'Odoo calcule et STOCKE justement pour
  // comparer des numeros ecrits differemment. Sans lui, la detection ratait :
  // « INNA NDONG HAIDY » porte « +237 6 50 04 85 18 » et « NDONGUE MARCEL »
  // « 650048518 » — aucune recherche textuelle ne rapproche les deux, alors
  // que leur phone_sanitized est identique (verifie le 16/12/2026).
  if (propre) clauses.push(["phone_sanitized", "=ilike", propre]);
  if (tel) clauses.push(["phone", "like", tel], ["mobile", "like", tel]);
  if (mob && mob !== tel) clauses.push(["phone", "like", mob], ["mobile", "like", mob]);
  if (mail) clauses.push(["email", "=ilike", mail]);
  if (clauses.length === 0) return [];

  // Un domaine Odoo en OU : autant de "|" que de clauses moins une.
  const domaine: unknown[] = [
    ...Array(clauses.length - 1).fill("|"),
    ...clauses,
  ];

  const trouves = await lire<PartnerOdoo>("res.partner", domaine, CHAMPS_PARTNER, {
    limit: 20,
  });

  return trouves
    .filter((p) => p.id !== fiche.id)
    .map((p) => {
      const raisons: string[] = [];
      const pTel = neufChiffres(texte(p.phone));
      const pMob = neufChiffres(texte(p.mobile));
      if (propre && texte(p.phone_sanitized) === propre) raisons.push("meme numero");
      if (tel && (pTel === tel || pMob === tel)) raisons.push("meme telephone");
      if (mob && mob !== tel && (pTel === mob || pMob === mob)) raisons.push("meme mobile");
      if (mail && texte(p.email).toLowerCase() === mail) raisons.push("meme email");
      return {
        id: p.id,
        nom: p.name,
        raison: raisons.join(", ") || "coordonnees proches",
        nbAchats: p.customer_rank ?? 0,
      };
    });
}

type PickingClient = {
  id: number;
  name: string;
  state: string;
  sale_id: Lien;
  x_studio_numero_facture_materielle: string | false;
  date_done: string | false;
  move_ids: number[];
};

type MoveClient = {
  id: number;
  picking_id: Lien;
  product_id: Lien;
  x_numero_serie: string | false;
  has_tracking: string | false;
};

const LIBELLES_ETAT: Record<string, string> = {
  draft: "Brouillon",
  waiting: "En attente",
  confirmed: "Confirme",
  assigned: "Pret",
  done: "Livre",
  cancel: "Annule",
};

export async function chargerClient(clientId: number): Promise<FicheClient | null> {
  const [fiche] = await lire<PartnerOdoo>(
    "res.partner", [["id", "=", clientId]], CHAMPS_PARTNER, { limit: 1 }
  );
  if (!fiche) return null;

  const pickings = await lire<PickingClient>(
    "stock.picking",
    [["partner_id", "=", clientId], ["picking_type_id.code", "=", "outgoing"]],
    ["name", "state", "sale_id", "x_studio_numero_facture_materielle",
      "date_done", "move_ids"],
    { limit: 100, order: "id desc" }
  );

  const idsMouvement = pickings.flatMap((p) => p.move_ids);
  const moves = idsMouvement.length
    ? await lire<MoveClient>(
        "stock.move",
        [["id", "in", idsMouvement]],
        ["picking_id", "product_id", "x_numero_serie", "has_tracking"],
        { limit: 400 }
      )
    : [];

  const lots = await chassisParMouvement(moves.map((m) => m.id));

  // Les commandes, pour le montant : la facture et la commande divergent
  // parfois (constate sur S00624, 500 000 d'ecart).
  const nomsCommande = [...new Set(pickings.map((p) => nomDe(p.sale_id)).filter(Boolean))];
  const commandes = nomsCommande.length
    ? await lire<{ name: string; amount_total: number }>(
        "sale.order", [["name", "in", nomsCommande]], ["name", "amount_total"],
        { limit: 100 }
      )
    : [];
  const montantParCommande = new Map(commandes.map((c) => [c.name, c.amount_total]));

  const vehicules: VehiculeClient[] = [];
  for (const p of pickings) {
    // Une reparation n'est pas une livraison de vehicule (voir estReparation).
    if (estReparation(nomDe(p.sale_id))) continue;

    const miens = moves.filter((m) => idDe(m.picking_id) === p.id);
    const serialise = miens.filter((m) => m.has_tracking === "serial");
    const ligne = serialise[0] ?? miens[0];
    if (!ligne) continue;

    const duLot = lots.get(ligne.id) ?? "";
    const libre = texte(ligne.x_numero_serie);
    const nomCommande = nomDe(p.sale_id);

    vehicules.push({
      chassis: duLot || libre,
      produit: nomDe(ligne.product_id),
      commande: nomCommande,
      montant: montantParCommande.get(nomCommande) ?? null,
      pickingId: p.id,
      reference: p.name,
      etat: LIBELLES_ETAT[p.state] ?? p.state,
      livreLe: p.date_done ? formaterDate(p.date_done) : "",
      numeroFactureMaterielle: texte(p.x_studio_numero_facture_materielle),
    });
  }

  const factures = await lire<{ amount_total: number; amount_residual: number }>(
    "account.move",
    [["partner_id", "=", clientId], ["move_type", "=", "out_invoice"],
      ["state", "=", "posted"]],
    ["amount_total", "amount_residual"],
    { limit: 200 }
  );
  const facture = factures.reduce((s, f) => s + (f.amount_total ?? 0), 0);
  const reste = factures.reduce((s, f) => s + (f.amount_residual ?? 0), 0);

  return {
    id: fiche.id,
    nom: fiche.name,
    telephone: texte(fiche.phone),
    mobile: texte(fiche.mobile),
    email: texte(fiche.email),
    adresse: texte(fiche.street),
    ville: texte(fiche.city),
    nui: texte(fiche.vat),
    piece: texte(fiche.x_studio_id_no),
    typePiece: texte(fiche.x_studio_id_type),
    societe: nomDe(fiche.parent_id),
    nbAchats: fiche.customer_rank ?? 0,
    doublons: await chercherDoublons(fiche),
    vehicules,
    facture,
    encaisse: facture - reste,
    reste,
  };
}

/** Un resultat de recherche : de quoi choisir, pas de quoi decider. */
export type ResultatClient = {
  id: number;
  nom: string;
  telephone: string;
  ville: string;
  nbAchats: number;
  societe: string;
};

/**
 * Cherche un CLIENT par nom, telephone, email ou piece d'identite.
 *
 * La recherche par chassis, commande ou numero de facture materielle passe par
 * `chercherParDossier` ci-dessous : elle doit d'abord trouver le transfert,
 * puis remonter a son client.
 */
export async function chercherClients(terme: string): Promise<ResultatClient[]> {
  const t = terme.trim();
  if (!t) return [];

  const chiffres = neufChiffres(t);
  const clauses: unknown[] = [
    ["name", "ilike", t],
    ["email", "ilike", t],
    ["x_studio_id_no", "ilike", t],
  ];
  if (chiffres) clauses.push(["phone", "like", chiffres], ["mobile", "like", chiffres]);

  const domaine: unknown[] = [...Array(clauses.length - 1).fill("|"), ...clauses];

  const trouves = await lire<PartnerOdoo>("res.partner", domaine, CHAMPS_PARTNER, {
    limit: 40,
    order: "customer_rank desc, name asc",
  });

  return trouves.map((p) => ({
    id: p.id,
    nom: p.name,
    telephone: texte(p.phone) || texte(p.mobile),
    ville: texte(p.city),
    nbAchats: p.customer_rank ?? 0,
    societe: nomDe(p.parent_id),
  }));
}

/** Les fiches correspondant a des identifiants connus. */
export async function clientsParIds(ids: number[]): Promise<ResultatClient[]> {
  if (ids.length === 0) return [];
  const trouves = await lire<PartnerOdoo>(
    "res.partner", [["id", "in", ids]], CHAMPS_PARTNER, { limit: 40 }
  );
  return trouves.map((p) => ({
    id: p.id,
    nom: p.name,
    telephone: texte(p.phone) || texte(p.mobile),
    ville: texte(p.city),
    nbAchats: p.customer_rank ?? 0,
    societe: nomDe(p.parent_id),
  }));
}

/**
 * Remonte au client depuis un chassis, une commande ou un numero FACT/MAT.
 *
 * Rend les identifiants de clients concernes, a passer ensuite a
 * `chercherClients`-like. On ne rend pas de dossier : l'ecran est par client.
 */
export async function clientsParDossier(terme: string): Promise<number[]> {
  const t = terme.trim();
  if (t.length < 4) return [];

  const parLot = await lire<{ picking_id: Lien }>(
    "stock.move.line",
    [["lot_id.name", "ilike", t], ["picking_id", "!=", false]],
    ["picking_id"],
    { limit: 20 }
  );

  const pickings = await lire<{ partner_id: Lien }>(
    "stock.picking",
    ["|", "|",
      ["name", "ilike", t],
      ["sale_id.name", "ilike", t],
      ["x_studio_numero_facture_materielle", "ilike", t]],
    ["partner_id"],
    { limit: 20 }
  );

  const idsPicking = parLot
    .map((l) => idDe(l.picking_id))
    .filter((x): x is number => x !== null);
  const parChassis = idsPicking.length
    ? await lire<{ partner_id: Lien }>(
        "stock.picking", [["id", "in", idsPicking]], ["partner_id"], { limit: 20 }
      )
    : [];

  const ids = [...pickings, ...parChassis]
    .map((p) => idDe(p.partner_id))
    .filter((x): x is number => x !== null);

  return [...new Set(ids)];
}
