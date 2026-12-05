/**
 * Mode demo — active par DEMO=1.
 *
 * Les noms, numeros de chassis, commandes et references de paiement sont
 * INVENTES. Seuls les SCENARIOS viennent de la production : numero en doublon,
 * transfert annule portant pourtant un numero, chassis absent, prix non
 * rattache a la ligne de commande. C'est la situation qui a de la valeur ici,
 * pas l'identite du client — et ce fichier part sur un depot distant.
 *
 * Aucun appel a Odoo. Les jeux de donnees reprennent de VRAIS dossiers Alpha
 * Motors en novembre 2026, transposes sur des clients fictifs.
 */

import type { Controle, Dossier } from "./controles";
import type { LigneListe } from "./liste";
import type { Complements, DossierCarteGrise, Intervention, Vehicule } from "./complements";

export const MODE_DEMO = process.env.DEMO === "1";

type Graine = {
  pickingId: number;
  reference: string;
  etat: string;
  annule?: boolean;
  client: string;
  commande: string;
  vehicule: string;
  chassis: string;
  numero: string;
  montant: number | null;
  solde: number | null;
  /** Date de remise au client. Vide = transfert non valide. */
  livre?: string;
  /** Controles en echec, par cle. Les autres sont consideres au vert. */
  echecs: Partial<Record<string, string>>;
  paiements: { name: string; date: string; amount: number; journal: string; lettre: boolean }[];
};

const GRAINES: Graine[] = [
  {
    pickingId: 151,
    reference: "AMC/OUT/00932",
    etat: "Pret",
    client: "ABENA Martial Joseph",
    commande: "S00101",
    vehicule: "CHANGAN X5 Plus (Gris Fonce)",
    chassis: "LX1AAA2A1AA100001",
    numero: "FACT/MAT 269082",
    montant: 15_000_000,
    solde: 0,
    echecs: { date_livraison: "Non valide — la Date Livraison sortira vide" },
    paiements: [
      { name: "PBNK1/2026/00035", date: "09/03/2026", amount: 6_000_000, journal: "Bank", lettre: true },
      { name: "PCSH1/2026/00055", date: "23/11/2026", amount: 8_000_000, journal: "Cash", lettre: true },
      { name: "PCSH1/2026/00056", date: "24/11/2026", amount: 1_000_000, journal: "Cash", lettre: true },
    ],
  },
  {
    pickingId: 161,
    reference: "AMC/OUT/00942",
    etat: "Pret",
    client: "NKOLO epse MBALLA Clarisse",
    commande: "S00102",
    vehicule: "CHANGAN X5 Plus (Gris Claire)",
    chassis: "LX1AAA2A1AA100002",
    numero: "FACT/MAT 269083",
    montant: 16_500_000,
    solde: 0,
    echecs: {
      fiche_client: "adresse vide",
      date_livraison: "Non valide — la Date Livraison sortira vide",
    },
    paiements: [
      { name: "PBNK1/2026/00045", date: "06/03/2026", amount: 10_000_000, journal: "Bank", lettre: true },
      { name: "PCSH1/2026/00057", date: "24/11/2026", amount: 6_500_000, journal: "Cash", lettre: true },
    ],
  },
  {
    pickingId: 235,
    reference: "AMC/OUT/00809",
    etat: "Pret",
    client: "SAMBA Aissatou",
    commande: "S00103",
    vehicule: "CHANGAN X5 Plus (Noir, Automatique)",
    chassis: "LX1AAA2A1AA100003",
    numero: "FACT/MAT 269078",
    montant: 15_000_000,
    solde: 0,
    echecs: {
      caracteristiques: "Vides — le bloc « Caracteristiques: » sortira sans rien",
      date_livraison: "Non valide — la Date Livraison sortira vide",
    },
    paiements: [
      { name: "PCSH1/2026/00051", date: "18/04/2026", amount: 10_500_000, journal: "Cash", lettre: true },
      { name: "PCSH1/2026/00053", date: "19/11/2026", amount: 4_500_000, journal: "Cash", lettre: true },
    ],
  },
  {
    pickingId: 234,
    reference: "AMC/OUT/00808",
    etat: "Pret",
    client: "EYENGA Pauline Rose",
    commande: "S00104",
    vehicule: "Jetour X70",
    chassis: "LX1BBB3B2BB200001",
    numero: "FACT/MAT 269075",
    montant: 23_000_000,
    solde: 0,
    livre: "18/11/2026",
    echecs: {
      fiche_client: "NIU a « 0 » (s'imprimera tel quel) · telephone et mobile identiques (imprime deux fois)",
      date_livraison: "Non valide — la Date Livraison sortira vide",
    },
    paiements: [
      { name: "PBNK1/2026/00011", date: "13/11/2026", amount: 10_000_000, journal: "Bank", lettre: true },
      { name: "PBNK1/2026/00012", date: "18/11/2026", amount: 13_000_000, journal: "Bank", lettre: true },
    ],
  },
  {
    pickingId: 166,
    reference: "AMC/OUT/00947",
    etat: "En attente",
    client: "TANKOU Bernard",
    commande: "S00105",
    vehicule: "CHANGAN UNI-K (4x4)",
    chassis: "",
    numero: "FACT/MAT 269079",
    montant: 35_000_000,
    solde: 20_000_000,
    echecs: {
      chassis: "Absent — le document sortirait avec « N.Ch : » vide",
      paiements: "Reste a encaisser : 20 000 000 FCFA",
      caracteristiques: "Vides — le bloc « Caracteristiques: » sortira sans rien",
      date_livraison: "Non valide — la Date Livraison sortira vide",
    },
    paiements: [
      { name: "PBNK1/2026/00050", date: "11/04/2026", amount: 15_000_000, journal: "Bank", lettre: true },
    ],
  },
  {
    pickingId: 162,
    reference: "AMC/OUT/00943",
    etat: "Pret",
    client: "ONANA epse FOUDA Celine",
    commande: "S00106",
    vehicule: "CHANGAN X5 Plus (Noir)",
    chassis: "",
    numero: "FACT/MAT 269077",
    montant: 15_000_000,
    solde: 3_000_000,
    echecs: {
      chassis: "Absent — le document sortirait avec « N.Ch : » vide",
      paiements: "Reste a encaisser : 3 000 000 FCFA",
      date_livraison: "Non valide — la Date Livraison sortira vide",
    },
    paiements: [
      { name: "PBNK1/2026/00046", date: "06/04/2026", amount: 7_000_000, journal: "Bank", lettre: true },
      { name: "PBNK1/2026/00067", date: "01/07/2026", amount: 5_000_000, journal: "Bank", lettre: true },
    ],
  },
  {
    pickingId: 230,
    reference: "AMC/OUT/00805",
    etat: "Annule",
    annule: true,
    client: "LIN WEI",
    commande: "S00107",
    vehicule: "CHANGAN X5 Plus",
    chassis: "",
    numero: "FACT/MAT 269073",
    montant: null,
    solde: null,
    echecs: {
      transfert_actif: "Le transfert est annule — ce document ne doit pas etre emis",
      chassis: "Absent — le document sortirait avec « N.Ch : » vide",
      paiements: "Aucune facture postee sur cette commande",
      caracteristiques: "Vides — le bloc « Caracteristiques: » sortira sans rien",
      date_livraison: "Non valide — la Date Livraison sortira vide",
    },
    paiements: [],
  },
  {
    pickingId: 231,
    reference: "AMC/INT/00090",
    etat: "Pret",
    client: "SOCIETE ORIFLAMME - MVONDO Paul",
    commande: "S00108",
    vehicule: "Dongfeng M-hero M50",
    chassis: "LX1CCC4C3CC300001",
    numero: "FACT/MAT 269074",
    montant: 95_000_000,
    solde: 0,
    livre: "20/04/2026",
    echecs: {
      prix: "Mouvement non rattache : la colonne Montant T.T.C. sortira vide",
      date_livraison: "Non valide — la Date Livraison sortira vide",
    },
    paiements: [
      { name: "PCSH1/2026/00028", date: "17/01/2025", amount: 76_000_000, journal: "Cash", lettre: true },
      { name: "PCSH1/2026/00029", date: "08/04/2026", amount: 19_000_000, journal: "Cash", lettre: true },
    ],
  },
];

const MODELE_CONTROLES: { cle: string; libelle: string; bloquant: boolean; detailOk: string }[] = [
  { cle: "transfert_actif", libelle: "Statut du transfert", bloquant: true, detailOk: "Etat : Pret" },
  { cle: "numero", libelle: "Numero de facture materielle", bloquant: true, detailOk: "" },
  { cle: "paiements", libelle: "Paiements encaisses", bloquant: true, detailOk: "Solde a zero" },
  { cle: "chassis", libelle: "Numero de chassis", bloquant: true, detailOk: "" },
  { cle: "prix", libelle: "Prix rattache a la ligne de commande", bloquant: true, detailOk: "Le montant s'imprimera" },
  { cle: "caracteristiques", libelle: "Caracteristiques techniques du produit", bloquant: false, detailOk: "Remplies" },
  { cle: "date_livraison", libelle: "Transfert valide", bloquant: false, detailOk: "La date de livraison s'imprimera" },
  { cle: "fiche_client", libelle: "Fiche client propre", bloquant: false, detailOk: "Rien a signaler" },
];

function controlesDe(g: Graine): Controle[] {
  return MODELE_CONTROLES.map((m) => {
    const echec = g.echecs[m.cle];
    let detailOk = m.detailOk;
    if (m.cle === "numero") detailOk = g.numero;
    if (m.cle === "chassis") detailOk = g.chassis;
    if (m.cle === "transfert_actif") detailOk = `Etat : ${g.etat}`;
    return {
      cle: m.cle,
      libelle: m.libelle,
      bloquant: m.bloquant,
      ok: !echec,
      detail: echec ?? detailOk,
    };
  });
}

function manquesDe(g: Graine): string[] {
  const m: string[] = [];
  if (g.annule) m.push("transfert annule");
  if (!g.numero) m.push("numero");
  if (!g.chassis) m.push("chassis");
  if (g.solde === null) m.push("pas de facture");
  else if (g.solde > 0) m.push("solde non encaisse");
  if (g.echecs.prix) m.push("prix non rattache");
  return m;
}

function correspond(g: Graine, terme: string): boolean {
  if (!terme) return true;
  const t = terme.toLowerCase();
  return [g.client, g.reference, g.commande, g.numero, g.chassis, g.vehicule]
    .some((v) => v.toLowerCase().includes(t));
}

export function listerDemo(recherche: string): LigneListe[] {
  return GRAINES.filter((g) => correspond(g, recherche.trim())).map((g) => ({
    pickingId: g.pickingId,
    reference: g.reference,
    etat: g.etat,
    annule: Boolean(g.annule),
    client: g.client,
    commande: g.commande,
    vehicule: g.vehicule,
    chassis: g.chassis,
    numero: g.numero,
    soldeRestant: g.solde,
    livreLe: g.livre ?? "",
    manques: manquesDe(g),
  }));
}

export function dossierDemo(pickingId: number): Dossier | null {
  const g = GRAINES.find((x) => x.pickingId === pickingId);
  if (!g) return null;
  const controles = controlesDe(g);
  return {
    pickingId: g.pickingId,
    reference: g.reference,
    etat: g.etat,
    client: g.client,
    clientId: g.pickingId, // identifiant factice, suffisant pour la demo
    commande: g.commande,
    vehicule: g.vehicule,
    chassis: g.chassis,
    numeroFactureMaterielle: g.numero,
    montant: g.montant,
    livreLe: g.livre ?? "",
    controles,
    pret: controles.every((c) => !c.bloquant || c.ok),
  };
}

export function paiementsDemo(pickingId: number) {
  const g = GRAINES.find((x) => x.pickingId === pickingId);
  return (g?.paiements ?? []).map((p) => ({
    name: p.name,
    date: p.date,
    amount: p.amount,
    journal: p.journal,
    lettre: p.lettre,
  }));
}

export function prochainNumeroDemo(): string {
  return "FACT/MAT 269084";
}

// ------------------------------------------- carte grise, assurance, SAV

const vide = (): Vehicule => ({
  chassis: "",
  couleur: "",
  etapePipeline: "",
  dedouanement: "",
  dateAssurance: "—",
  dateFinAssurance: "—",
  numeroCertificat: "",
  dateCertificat: "—",
});

type Complement = {
  vehicule: Vehicule | null;
  carteGrise: DossierCarteGrise[];
  sav: Intervention[];
};

const COMPLEMENTS: Record<number, Complement> = {
  // ABENA Martial — vehicule en entrepot, dossier carte grise ouvert, pas de SAV
  151: {
    vehicule: {
      ...vide(),
      chassis: "LX1AAA2A1AA100001",
      couleur: "Gris Fonce",
      etapePipeline: "Entrepot",
      dedouanement: "Dedouane",
    },
    carteGrise: [{ reference: "CE 041 PA", etape: "Pret", date: "24/11/2026", immatriculation: "CE 041 PA", numeroCarteGrise: "", valideJusquau: "24/11/2036" }],
    sav: [],
  },
  // NKOLO — pas encore dedouane, aucun dossier carte grise ouvert
  161: {
    vehicule: {
      ...vide(),
      chassis: "LX1AAA2A1AA100002",
      couleur: "Gris Claire",
      etapePipeline: "Entrepot",
      dedouanement: "Non dedouane",
    },
    carteGrise: [],
    sav: [],
  },
  // Samba Aissatou — dossier carte grise au ministere
  235: {
    vehicule: {
      ...vide(),
      chassis: "LX1AAA2A1AA100003",
      couleur: "Noire",
      etapePipeline: "Entrepot",
      dedouanement: "Dedouane",
    },
    carteGrise: [{ reference: "CE 041 PA", etape: "Pret", date: "24/11/2026", immatriculation: "CE 041 PA", numeroCarteGrise: "", valideJusquau: "24/11/2036" }],
    sav: [],
  },
  // Belha — le cas complet : livre, assure, carte grise recue, deux fiches SAV
  // dont une restee « Nouveau », pour montrer le drapeau.
  234: {
    vehicule: {
      ...vide(),
      chassis: "LX1BBB3B2BB200001",
      couleur: "Gris",
      etapePipeline: "Livree",
      dedouanement: "Dedouane",
      dateAssurance: "18/11/2026",
      dateFinAssurance: "17/11/2027",
      numeroCertificat: "CERT-2026-1184",
      dateCertificat: "18/11/2026",
    },
    carteGrise: [{ reference: "CE 041 PA", etape: "Pret", date: "24/11/2026", immatriculation: "CE 041 PA", numeroCarteGrise: "", valideJusquau: "24/11/2036" }],
    sav: [
      {
        description: "Vidange 5 000 km",
        date: "20/11/2026",
        type: "Vidange",
        kilometrage: 5_000,
        prochaineVidange: 10_000,
        typeHuile: "QUARTZ",
        montant: 45_000,
        responsable: "Service technique",
        nonRemplie: false,
      },
      {
        description: "Nouveau",
        date: "—",
        type: "",
        kilometrage: null,
        prochaineVidange: null,
        typeHuile: "",
        montant: null,
        responsable: "",
        nonRemplie: true,
      },
    ],
  },
  // ORIFLAMME — livre au client, un check-up
  231: {
    vehicule: {
      ...vide(),
      chassis: "LX1CCC4C3CC300001",
      couleur: "Noir",
      etapePipeline: "Livree",
      dedouanement: "Dedouane",
      dateAssurance: "15/04/2026",
      dateFinAssurance: "14/04/2027",
    },
    carteGrise: [{ reference: "CE 041 PA", etape: "Pret", date: "24/11/2026", immatriculation: "CE 041 PA", numeroCarteGrise: "", valideJusquau: "24/11/2036" }],
    sav: [
      {
        description: "Check-up 1 000 km",
        date: "02/05/2026",
        type: "Check Up",
        kilometrage: 1_050,
        prochaineVidange: 6_000,
        typeHuile: "RUBIA",
        montant: null,
        responsable: "Service technique",
        nonRemplie: false,
      },
    ],
  },
};

export function complementsDemo(pickingId: number): Complements {
  const c = COMPLEMENTS[pickingId];
  return {
    // Sans chassis, il n'y a pas de fiche vehicule — c'est le cas de Tankou,
    // Onana et LIN WEI.
    vehicule: c?.vehicule ?? null,
    vehiculeErreur: null,
    carteGrise: c?.carteGrise ?? [],
    carteGriseErreur: null,
    sav: c?.sav ?? [],
    savErreur: null,
  };
}
