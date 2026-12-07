/**
 * Moteur de controle de la facture materielle.
 *
 * Ecrit UNE SEULE FOIS ici, et expose en API (/api/controles) pour que le bot
 * Lark l'interroge au lieu de reimplementer la meme logique — sinon les deux
 * divergent en quelques mois.
 *
 * Chaque controle vient d'un defaut reellement constate en production chez
 * Alpha Motors en novembre 2026, pas d'une bonne pratique theorique.
 */

import { lire, compter, idDe, nomDe, formaterFcfa, formaterDate,
  chassisParMouvement, chassisPlausible, estReparation, type Lien } from "./odoo";
import { MODE_DEMO, dossierDemo, prochainNumeroDemo } from "./demo";

export type Controle = {
  cle: string;
  libelle: string;
  ok: boolean;
  /** Un controle bloquant rend le document inutilisable pour l'assurance ou la livraison. */
  bloquant: boolean;
  detail: string;
  /** Ce qu'il y a a faire, en clair. Affiche uniquement quand le controle echoue. */
  quoiFaire?: string;
};

export type Dossier = {
  pickingId: number;
  reference: string;
  etat: string;
  client: string;
  clientId: number | null;
  commande: string;
  vehicule: string;
  chassis: string;
  numeroFactureMaterielle: string;
  montant: number | null;
  /** Date de remise du vehicule au client. Vide si le transfert n'est pas valide. */
  livreLe: string;
  controles: Controle[];
  /** true seulement si aucun controle bloquant n'est en echec. */
  pret: boolean;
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

type Move = {
  id: number;
  product_id: Lien;
  quantity: number;
  x_numero_serie: string | false;
  sale_line_id: Lien;
  /** Relie a product_id.tracking. « serial » = produit a numero de serie, donc un vehicule. */
  has_tracking: string | false;
};

type Facture = {
  id: number;
  name: string;
  state: string;
  payment_state: string;
  amount_total: number;
  amount_residual: number;
  invoice_payment_term_id: Lien;
};

const LIBELLES_ETAT: Record<string, string> = {
  draft: "Brouillon",
  waiting: "En attente d'une autre operation",
  confirmed: "En attente",
  assigned: "Pret",
  done: "Fait",
  cancel: "Annule",
};

export const libelleEtat = (e: string) => LIBELLES_ETAT[e] ?? e;

/**
 * Apercu du prochain numero, lu sur la SEQUENCE Odoo `delivery.facture.materielle`.
 *
 * NE JAMAIS calculer « plus grand numero existant + 1 » : le compteur de la
 * sequence est independant du contenu du champ. Le 24/11/2026, un calcul max+1
 * a attribue 260082 et 260083 a deux transferts alors que le compteur de la
 * sequence etait encore a 82 — elle a redistribue les deux memes numeros le
 * lendemain, creant deux doublons en production.
 *
 * C'est un APERCU, pas une reservation : seul `next_by_code` cote Odoo retire
 * reellement un numero, de facon atomique. L'attribution passe donc par
 * l'action serveur Odoo (voir attribuerNumero dans rapport.ts).
 */
export async function prochainNumero(): Promise<string> {
  if (MODE_DEMO) return prochainNumeroDemo();

  const [sequence] = await lire<{
    prefix: string | false;
    suffix: string | false;
    padding: number;
    number_next_actual: number;
  }>(
    "ir.sequence",
    [["code", "=", "delivery.facture.materielle"]],
    ["prefix", "suffix", "padding", "number_next_actual"],
    { limit: 1 }
  );

  if (!sequence) return "";

  const maintenant = new Date();
  const interpoler = (motif: string) =>
    motif
      .replace(/%\(year\)s/g, String(maintenant.getFullYear()))
      .replace(/%\(y\)s/g, String(maintenant.getFullYear()).slice(-2))
      .replace(/%\(month\)s/g, String(maintenant.getMonth() + 1).padStart(2, "0"))
      .replace(/%\(day\)s/g, String(maintenant.getDate()).padStart(2, "0"));

  const prefixe = interpoler(typeof sequence.prefix === "string" ? sequence.prefix : "");
  const suffixe = interpoler(typeof sequence.suffix === "string" ? sequence.suffix : "");
  const numero = String(sequence.number_next_actual).padStart(sequence.padding ?? 0, "0");

  return `${prefixe}${numero}${suffixe}`;
}

export async function controlerDossier(pickingId: number): Promise<Dossier | null> {
  if (MODE_DEMO) return dossierDemo(pickingId);

  const [picking] = await lire<Picking>(
    "stock.picking",
    [["id", "=", pickingId]],
    [
      "name",
      "state",
      "partner_id",
      "sale_id",
      "x_studio_numero_facture_materielle",
      "date_done",
      "move_ids",
    ],
    { limit: 1 }
  );
  if (!picking) return null;

  const controles: Controle[] = [];

  // --- 1. Le transfert ne doit pas etre annule ---------------------------
  // FACT/MAT 260073 est attache a AMC/OUT/00205, un transfert annule : le
  // numero est brule et un client peut detenir un document sans livraison.
  controles.push({
    cle: "transfert_actif",
    libelle: "Statut du transfert",
    ok: picking.state !== "cancel",
    bloquant: true,
    detail:
      picking.state === "cancel"
        ? "Le transfert est annule — ce document ne doit pas etre emis"
        : `Etat : ${libelleEtat(picking.state)}`,
    quoiFaire: "Ne pas emettre ce document. Repartir du bon de livraison actif.",
  });

  // --- 2. Numero attribue, et unique ------------------------------------
  const numero = picking.x_studio_numero_facture_materielle;
  if (typeof numero === "string" && numero.trim()) {
    const occurrences = await compter("stock.picking", [
      ["x_studio_numero_facture_materielle", "=", numero],
    ]);
    controles.push({
      cle: "numero",
      libelle: "Numero de facture materielle",
      ok: occurrences === 1,
      bloquant: true,
      detail:
        occurrences === 1
          ? numero
          : `${numero} — en DOUBLON sur ${occurrences} transferts`,
      quoiFaire:
        "Ce numero est deja utilise sur un autre transfert. Vider le champ, puis " +
        "relancer l'action Odoo « Creer Code de Facture Materielle » pour en tirer un neuf.",
    });
  } else {
    const apercu = await prochainNumero();
    controles.push({
      cle: "numero",
      libelle: "Numero de facture materielle",
      ok: false,
      bloquant: true,
      detail: "Pas encore attribue",
      quoiFaire:
        "Lancer l'action Odoo « Creer Code de Facture Materielle » sur le transfert." +
        (apercu ? ` Elle tirera ${apercu} de la sequence.` : "") +
        " Ne jamais saisir le numero a la main : la sequence ne le saurait pas et " +
        "redistribuerait le meme plus tard.",
    });
  }

  // --- 3. Les paiements -------------------------------------------------
  // La premiere des deux conditions posees par la direction commerciale.
  const commandeId = idDe(picking.sale_id);
  let factures: Facture[] = [];
  if (commandeId) {
    factures = await lire<Facture>(
      "account.move",
      [["invoice_origin", "=", nomDe(picking.sale_id)], ["move_type", "=", "out_invoice"]],
      [
        "name",
        "state",
        "payment_state",
        "amount_total",
        "amount_residual",
        "invoice_payment_term_id",
      ],
      { limit: 10 }
    );
  }
  const postees = factures.filter((f) => f.state === "posted");
  const solde = postees.reduce((s, f) => s + (f.amount_residual ?? 0), 0);
  const total = postees.reduce((s, f) => s + (f.amount_total ?? 0), 0);

  if (postees.length === 0) {
    controles.push({
      cle: "paiements",
      libelle: "Paiements encaisses",
      ok: false,
      bloquant: true,
      detail: "Aucune facture postee sur cette commande",
      quoiFaire: "Creer et confirmer la facture client avant d'emettre la facture materielle.",
    });
  } else {
    controles.push({
      cle: "paiements",
      libelle: "Paiements encaisses",
      ok: solde === 0,
      bloquant: true,
      detail:
        solde === 0
          ? `Solde a zero — ${postees.map((f) => f.name).join(", ")}`
          : `Reste a encaisser : ${formaterFcfa(solde)}`,
      quoiFaire: "Enregistrer le versement manquant sur la facture, puis le lettrer.",
    });

    // --- 3b. Tranches : avertissement, pas blocage ----------------------
    // Le tableau PAIEMENT du rapport boucle sur les lettrages partiels, pas
    // sur les paiements. Une condition en plusieurs echeances le fragmente :
    // un versement de 13 350 000 est sorti en deux lignes de 4 758 700 et
    // 8 591 300, avec la date d'echeance au lieu de la date d'encaissement.
    const avecTranches = postees.filter((f) => Array.isArray(f.invoice_payment_term_id));
    if (avecTranches.length > 0) {
      const echeances = await compter("account.move.line", [
        ["move_id", "in", postees.map((f) => f.id)],
        ["display_type", "=", "payment_term"],
      ]);
      controles.push({
        cle: "tranches",
        libelle: "Tableau des paiements lisible",
        ok: echeances <= 1,
        bloquant: false,
        detail:
          echeances <= 1
            ? "Une seule echeance — le tableau sortira propre"
            : `${echeances} echeances : le tableau affichera des lettrages partiels, pas les versements reels`,
      });
    }
  }

  // --- 4. Le chassis ----------------------------------------------------
  // La seconde des deux conditions. Sans lui, le document ne sert a rien :
  // c'est le N.Ch que l'assurance et la carte grise reclament.
  const moves = picking.move_ids.length
    ? await lire<Move>(
        "stock.move",
        [["id", "in", picking.move_ids]],
        ["product_id", "quantity", "x_numero_serie", "sale_line_id", "has_tracking"],
        { limit: 20 }
      )
    : [];

  // La ligne vehicule : categorie hors {All, Piece detachee, Remise}, comme dans le rapport.
  const produits = moves.length
    ? await lire<{ id: number; categ_id: Lien; x_studio_caractristiques_techniques: string | false }>(
        "product.product",
        [["id", "in", moves.map((m) => idDe(m.product_id)).filter((x): x is number => x !== null)], ["active", "in", [true, false]]],
        ["categ_id", "x_studio_caractristiques_techniques"],
        { limit: 20 }
      )
    : [];
  // Le signal le plus juste est le SUIVI du produit : un numero de chassis
  // n'existe que sur un produit a numero de serie. La categorie n'est qu'un
  // repli, car les categories d'Alpha Motors sont inegalement renseignees
  // (« byd seal U » est en categorie « All » alors que c'est un vehicule).
  const CATEGORIES_HORS_VEHICULE = [1, 21, 23];
  const estVehicule = (m: Move) => {
    const p = produits.find((x) => x.id === idDe(m.product_id));
    const cat = p ? idDe(p.categ_id) : null;
    return cat !== null && !CATEGORIES_HORS_VEHICULE.includes(cat);
  };
  const serialise = moves.filter((m) => m.has_tracking === "serial");
  const ligneVehicule = serialise[0] ?? moves.find(estVehicule) ?? moves[0];

  // --- 0. Ce dossier remet-il vraiment un vehicule ? --------------------
  // Place en tete de liste (unshift) parce que c'est la question prealable :
  // si la reponse est non, aucun autre controle n'a de sens.
  //
  // Deux signaux en OU, le meme couple que la liste (voir supportsDeFacture
  // dans liste.ts) : une ligne a numero de serie, ou une ligne rangee dans la
  // branche de categories « Vehicule ». Il faut les deux parce que « pick up
  // GWM WING 7 », « Deepal G-318 » et « yutong » sont de vrais vehicules
  // laisses en categorie « All », tandis qu'un vehicule mal configure pourrait
  // n'avoir aucun numero de serie.
  //
  // Un devis de reparation (R000xx) est ecarte d'office, quel que soit son
  // contenu.
  const estCategorieVehicule = (m: Move) => {
    const p = produits.find((x) => x.id === idDe(m.product_id));
    return /v[eé]hicule/i.test(nomDe(p?.categ_id ?? false));
  };
  // Sur un devis de reparation on exige le signal FORT (la categorie
  // Vehicule) et non le simple numero de serie, que portent aussi quelques
  // pieces. Mais le contenu l'emporte sur le numero : AMC/OUT/00110 est une
  // vraie livraison rattachee a R00015, une commande de vehicule renommee par
  // erreur. Voir supportsDeFacture dans liste.ts.
  const reparation = estReparation(nomDe(picking.sale_id));
  const remetUnVehicule = reparation
    ? moves.some(estCategorieVehicule)
    : moves.some((m) => m.has_tracking === "serial" || estCategorieVehicule(m));

  if (!remetUnVehicule) {
    controles.unshift({
      cle: "nature",
      libelle: "Nature du dossier",
      ok: false,
      bloquant: true,
      detail: reparation
        ? `${nomDe(picking.sale_id)} est un devis de reparation, pas une vente de vehicule`
        : "Aucune ligne de ce transfert n'est un vehicule — ce sont des pieces ou des prestations",
      quoiFaire:
        "Aucune facture materielle ici. Le document attendu est la proforma " +
        "garage, puis la facture et le recu de paiement. Ne jamais tirer un " +
        "numero FACT/MAT sur une reparation : il serait perdu pour un vehicule." +
        (reparation
          ? ""
          : " Si c'est pourtant bien une livraison de vehicule, le produit est " +
            "mal configure : il lui manque le suivi par numero de serie ou la " +
            "categorie Vehicule."),
    });
  }

  // Un bon qui ne vend que des pieces ou des prestations n'a pas de chassis a
  // porter. Exiger un chassis dessus produisait 31 faux blocages sur 44
  // (constate le 27/11/2026 : garnitures de frein, filtres, « Remise »...).
  const porteUnVehicule = serialise.length > 0;

  // Le chassis fait foi dans le LOT Odoo, pas dans le champ texte Studio.
  const lots = await chassisParMouvement(moves.map((x) => x.id));

  const texteLibre =
    ligneVehicule && typeof ligneVehicule.x_numero_serie === "string"
      ? ligneVehicule.x_numero_serie.trim()
      : "";
  const duLot = ligneVehicule ? (lots.get(ligneVehicule.id) ?? "") : "";
  // Le lot d'abord ; le champ texte ne sert que s'il n'y a pas de lot du tout.
  const chassis = duLot || texteLibre;
  const desaccord =
    duLot && texteLibre && duLot.toUpperCase() !== texteLibre.toUpperCase();

  controles.push({
    cle: "chassis",
    libelle: "Numero de chassis",
    ok: porteUnVehicule ? Boolean(chassis) : true,
    bloquant: porteUnVehicule,
    detail: porteUnVehicule
      ? chassis || "Absent — le document sortirait avec « N.Ch : » vide"
      : "Sans objet — ce bon ne contient aucun produit a numero de serie",
    quoiFaire:
      "Affecter le numero de serie du vehicule sur la ligne du bon de livraison — " +
      "le LOT Odoo, pas le champ texte. Le vehicule doit etre entre en stock.",
  });

  // --- 4 bis. Le chassis est-il un VIN credible ? ------------------------
  // La norme VIN exclut I, O et Q pour qu'on ne les confonde pas avec 1 et 0.
  // Un numero qui en contient vient d'une saisie manuelle — ou d'un lot
  // provisoire du genre « TEST CLIENT 1 », dont il existait 5 exemplaires.
  if (porteUnVehicule && chassis) {
    const plausible = chassisPlausible(chassis);
    controles.push({
      cle: "chassis_forme",
      libelle: "Forme du numero de chassis",
      ok: plausible,
      bloquant: false,
      detail: plausible
        ? "17 caracteres, forme valide"
        : `« ${chassis} » n'est pas un VIN valide (17 caracteres, sans I, O ni Q)`,
      quoiFaire: "Corriger le lot dans Odoo — un lot provisoire ou mal saisi sortira tel quel sur le document.",
    });
  }

  // --- 4 ter. Les deux champs se contredisent-ils ? ----------------------
  if (desaccord) {
    controles.push({
      cle: "chassis_divergent",
      libelle: "Chassis en double",
      ok: false,
      bloquant: false,
      detail: `Le lot dit « ${duLot} », le champ texte dit « ${texteLibre} » — c'est le lot qui est imprime`,
      quoiFaire: "Aligner le champ texte sur le lot, ou le vider. Deux champs pour un meme numero finissent toujours par diverger.",
    });
  }

  // --- 5. Le prix -------------------------------------------------------
  // La troisieme condition, celle que personne ne voit venir : sans le lien
  // vers la ligne de commande, la colonne Montant T.T.C. sort VIDE. C'est le
  // cas sur presque tous les documents deja emis, dont ORIFLAMME et Eyenga.
  const prixRattache = ligneVehicule ? Array.isArray(ligneVehicule.sale_line_id) : false;
  controles.push({
    cle: "prix",
    libelle: "Prix rattache a la ligne de commande",
    ok: prixRattache,
    bloquant: true,
    detail: prixRattache
      ? "Le montant s'imprimera"
      : "La colonne Montant T.T.C. sortira vide",
    quoiFaire:
      "Rattacher la ligne du bon de livraison a la ligne de commande. " +
      "Arrive quand le transfert a ete cree a la main au lieu d'etre genere par la commande.",
  });

  // --- 6. Caracteristiques techniques (cosmetique) ----------------------
  const produitVehicule = ligneVehicule
    ? produits.find((p) => p.id === idDe(ligneVehicule.product_id))
    : undefined;
  const aCaracteristiques =
    typeof produitVehicule?.x_studio_caractristiques_techniques === "string" &&
    produitVehicule.x_studio_caractristiques_techniques.trim().length > 0;
  controles.push({
    cle: "caracteristiques",
    libelle: "Caracteristiques techniques du produit",
    ok: aCaracteristiques,
    bloquant: false,
    detail: aCaracteristiques
      ? "Remplies"
      : "Vides — le bloc « Caracteristiques: » sortira sans rien",
  });

  // --- 7. Date de livraison (cosmetique) --------------------------------
  const valide = Boolean(picking.date_done);
  controles.push({
    cle: "date_livraison",
    libelle: "Transfert valide",
    ok: valide,
    bloquant: false,
    detail: valide
      ? "La date de livraison s'imprimera"
      : "Non valide — la Date Livraison sortira vide",
  });

  // --- 8. Fiche client (cosmetique) -------------------------------------
  const clientId = idDe(picking.partner_id);
  if (clientId) {
    const [client] = await lire<{
      contact_address: string | false;
      phone: string | false;
      mobile: string | false;
      vat: string | false;
    }>(
      "res.partner",
      [["id", "=", clientId]],
      ["contact_address", "phone", "mobile", "vat"],
      { limit: 1 }
    );
    const soucis: string[] = [];
    if (client) {
      const adresse = typeof client.contact_address === "string" ? client.contact_address.trim() : "";
      if (!adresse) soucis.push("adresse vide");
      if (client.vat === "0") soucis.push("NIU a « 0 » (s'imprimera tel quel)");
      if (
        typeof client.phone === "string" &&
        typeof client.mobile === "string" &&
        client.phone.trim() === client.mobile.trim() &&
        client.phone.trim()
      ) {
        soucis.push("telephone et mobile identiques (imprime deux fois)");
      }
    }
    controles.push({
      cle: "fiche_client",
      libelle: "Fiche client propre",
      ok: soucis.length === 0,
      bloquant: false,
      detail: soucis.length === 0 ? "Rien a signaler" : soucis.join(" · "),
    });
  }

  return {
    pickingId: picking.id,
    reference: picking.name,
    etat: libelleEtat(picking.state),
    client: nomDe(picking.partner_id),
    clientId,
    commande: nomDe(picking.sale_id),
    vehicule: ligneVehicule ? nomDe(ligneVehicule.product_id) : "—",
    chassis,
    numeroFactureMaterielle: typeof numero === "string" ? numero : "",
    montant: total || null,
    livreLe: picking.date_done ? formaterDate(picking.date_done) : "",
    controles,
    pret: controles.every((c) => !c.bloquant || c.ok),
  };
}

/** Resume court pour le bot Lark : « prete » ou la liste de ce qui manque. */
export function resumer(d: Dossier): string {
  if (d.pret) {
    const avertissements = d.controles.filter((c) => !c.bloquant && !c.ok);
    const suffixe = avertissements.length
      ? ` (a verifier : ${avertissements.map((c) => c.libelle.toLowerCase()).join(", ")})`
      : "";
    return `${d.numeroFactureMaterielle} prete a imprimer — ${d.client}, ${d.vehicule}, chassis ${d.chassis}${suffixe}`;
  }
  const manquants = d.controles.filter((c) => c.bloquant && !c.ok);
  return `Pas prete pour ${d.client} — ${manquants.map((c) => `${c.libelle} : ${c.detail}`).join(" · ")}`;
}
