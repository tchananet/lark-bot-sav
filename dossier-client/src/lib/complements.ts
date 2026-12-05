/**
 * Les trois blocs qui completent le dossier : carte grise, assurance, SAV.
 *
 * Chacun est isole dans son propre try/catch : si un modele a bouge, le bloc
 * affiche son erreur et les deux autres continuent de s'afficher. Une page de
 * consultation ne doit jamais tomber entiere pour un champ renomme.
 *
 * Noms de champs verifies en lecture sur la production en novembre 2026, SAUF
 * ceux de x_carte_grise : le module dedie `dossier.carte.grise` est vide (il compte
 * zero dossier a ce jour), donc le champ qui pointe vers le client est
 * DECOUVERT a l'execution au lieu d'etre devine.
 */

import { lire, idDe, nomDe, formaterDate, type Lien } from "./odoo";
import { MODE_DEMO, complementsDemo } from "./demo";

export type Vehicule = {
  chassis: string;
  couleur: string;
  etapePipeline: string;
  dedouanement: string;
  dateAssurance: string;
  dateFinAssurance: string;
  numeroCertificat: string;
  dateCertificat: string;
};

export type DossierCarteGrise = {
  reference: string;
  etape: string;
  date: string;
  /** Plaque d'immatriculation, quand elle est deja attribuee. */
  immatriculation: string;
  /** Numero porte par la carte grise elle-meme. */
  numeroCarteGrise: string;
  /** Fin de validite. */
  valideJusquau: string;
};

export type Intervention = {
  description: string;
  date: string;
  type: string;
  kilometrage: number | null;
  prochaineVidange: number | null;
  typeHuile: string;
  montant: number | null;
  responsable: string;
  /** true si la fiche est restee nommee « Nouveau » — elle existe mais n'a pas ete remplie. */
  nonRemplie: boolean;
};

export type Complements = {
  vehicule: Vehicule | null;
  vehiculeErreur: string | null;
  carteGrise: DossierCarteGrise[];
  carteGriseErreur: string | null;
  sav: Intervention[];
  savErreur: string | null;
};

const message = (e: unknown) => (e instanceof Error ? e.message : "erreur inconnue");
const texte = (v: unknown): string => (typeof v === "string" && v.trim() ? v.trim() : "");
const entier = (v: unknown): number | null => (typeof v === "number" && v !== 0 ? v : null);

/** Etiquettes du champ « Barre de statut du pipeline » : les valeurs brutes sont illisibles. */
const ETAPES_PIPELINE: Record<string, string> = {
  "En commande": "En commande",
  status1: "Usine",
  status2: "Bateau",
  status3: "Port",
  Entrepot: "Entrepot",
  "Livrée": "Livree",
};

export async function chargerComplements(
  pickingId: number,
  chassis: string,
  clientId: number | null
): Promise<Complements> {
  if (MODE_DEMO) return complementsDemo(pickingId);

  const [vehicule, carteGrise, sav] = await Promise.all([
    chargerVehicule(chassis),
    chargerCarteGrise(clientId, chassis),
    chargerSav(chassis),
  ]);

  return {
    vehicule: vehicule.donnees,
    vehiculeErreur: vehicule.erreur,
    carteGrise: carteGrise.donnees,
    carteGriseErreur: carteGrise.erreur,
    sav: sav.donnees,
    savErreur: sav.erreur,
  };
}

// ---------------------------------------------------------------- vehicule

type Lot = {
  id: number;
  name: string;
  x_studio_couleur: string | false;
  x_studio_selection_field_72j_1j0ugovgo: string | false;
  x_studio_statut_dedouanement: string | false;
  x_studio_date_assurance: string | false;
  x_studio_date_fin_assurance: string | false;
  x_studio_num_certificat: string | false;
  x_studio_date_certificat: string | false;
};

async function chargerVehicule(chassis: string) {
  if (!chassis) return { donnees: null, erreur: null };
  try {
    const [lot] = await lire<Lot>(
      "stock.lot",
      [["name", "=", chassis]],
      [
        "name",
        "x_studio_couleur",
        "x_studio_selection_field_72j_1j0ugovgo",
        "x_studio_statut_dedouanement",
        "x_studio_date_assurance",
        "x_studio_date_fin_assurance",
        "x_studio_num_certificat",
        "x_studio_date_certificat",
      ],
      { limit: 1 }
    );
    if (!lot) return { donnees: null, erreur: null };

    const brutEtape = texte(lot.x_studio_selection_field_72j_1j0ugovgo);
    return {
      donnees: {
        chassis: lot.name,
        couleur: texte(lot.x_studio_couleur),
        etapePipeline: brutEtape ? (ETAPES_PIPELINE[brutEtape] ?? brutEtape) : "",
        dedouanement: texte(lot.x_studio_statut_dedouanement),
        dateAssurance: formaterDate(lot.x_studio_date_assurance),
        dateFinAssurance: formaterDate(lot.x_studio_date_fin_assurance),
        numeroCertificat: texte(lot.x_studio_num_certificat),
        dateCertificat: formaterDate(lot.x_studio_date_certificat),
      } satisfies Vehicule,
      erreur: null,
    };
  } catch (e) {
    return { donnees: null, erreur: message(e) };
  }
}

// ------------------------------------------------------------- carte grise

type CarteGrise = {
  x_name: string | false;
  x_studio_immatriculation: string | false;
  x_studio_numero_carte_grise: string | false;
  x_studio_selection_field_238_1jajfkk69: string | false;
  x_studio_date: string | false;
  x_studio_au: string | false;
  x_studio_numro_chasss: Lien;
};

/**
 * Carte grise : on lit `x_carte_grise`, PAS `dossier.carte.grise`.
 *
 * Les deux existent dans cet Odoo. Le module dedie `dossier.carte.grise` est
 * installe mais vide — **0 enregistrement** au 27/11/2026. Les 13 vrais
 * dossiers vivent dans le modele Studio `x_carte_grise`. Mon code lisait le
 * module vide et concluait « aucun dossier de carte grise » sur tous les
 * vehicules.
 *
 * On interroge par le CHASSIS (`x_studio_numro_chasss` → stock.lot) et non par
 * le client : le rattachement au vehicule est fiable, le champ client n'est
 * qu'un texte libre recopie a la main.
 */
async function chargerCarteGrise(_clientId: number | null, chassis: string) {
  if (!chassis) return { donnees: [], erreur: null };
  try {
    const dossiers = await lire<CarteGrise>(
      "x_carte_grise",
      [["x_studio_numro_chasss.name", "=", chassis]],
      [
        "x_name",
        "x_studio_immatriculation",
        "x_studio_numero_carte_grise",
        "x_studio_selection_field_238_1jajfkk69",
        "x_studio_date",
        "x_studio_au",
        "x_studio_numro_chasss",
      ],
      { limit: 10, order: "id desc" }
    );

    return {
      donnees: dossiers.map((d) => {
        // `x_name` reste « Nouveau » sur tous les enregistrements constates :
        // la description n'est jamais remplie. L'immatriculation est la
        // reference utile pour un humain.
        const nom = texte(d.x_name);
        const immat = texte(d.x_studio_immatriculation);
        return {
          reference: immat || (nom && nom !== "Nouveau" ? nom : "Sans reference"),
          etape: texte(d.x_studio_selection_field_238_1jajfkk69) || "Sans statut",
          date: formaterDate(d.x_studio_date),
          immatriculation: immat,
          numeroCarteGrise: texte(d.x_studio_numero_carte_grise),
          valideJusquau: formaterDate(d.x_studio_au),
        } satisfies DossierCarteGrise;
      }),
      erreur: null,
    };
  } catch (e) {
    return { donnees: [], erreur: message(e) };
  }
}

// --------------------------------------------------------------------- SAV

type FicheSav = {
  x_name: string | false;
  x_studio_date: string | false;
  x_studio_kilomtrage: number | false;
  x_studio_prochaine_vidange: number | false;
  x_studio_type_huile: string | false;
  x_studio_maintenance: string | false;
  x_studio_reparation: string | false;
  x_studio_montant_facture_garage: number | false;
  x_studio_user_id: Lien;
  x_studio_numero_de_chassis: Lien;
};

async function chargerSav(chassis: string) {
  if (!chassis) return { donnees: [], erreur: null };
  try {
    const fiches = await lire<FicheSav>(
      "x_service_apres_ventes",
      [["x_studio_numero_de_chassis.name", "=", chassis]],
      [
        "x_name",
        "x_studio_date",
        "x_studio_kilomtrage",
        "x_studio_prochaine_vidange",
        "x_studio_type_huile",
        "x_studio_maintenance",
        "x_studio_reparation",
        "x_studio_montant_facture_garage",
        "x_studio_user_id",
        "x_studio_numero_de_chassis",
      ],
      { limit: 20, order: "id desc" }
    );

    return {
      donnees: fiches.map((f) => {
        const description = texte(f.x_name);
        const types = [texte(f.x_studio_maintenance), texte(f.x_studio_reparation)].filter(Boolean);
        return {
          description: description || "Sans description",
          date: formaterDate(f.x_studio_date),
          type: types.join(" · "),
          kilometrage: entier(f.x_studio_kilomtrage),
          prochaineVidange: entier(f.x_studio_prochaine_vidange),
          typeHuile: texte(f.x_studio_type_huile),
          montant: entier(f.x_studio_montant_facture_garage),
          responsable: nomDe(f.x_studio_user_id),
          // ~80 des 89 fiches de la base sont restees nommees « Nouveau » :
          // la fiche a ete ouverte puis abandonnee. On le signale au lieu de
          // la presenter comme une intervention reelle.
          nonRemplie: !description || description.toLowerCase() === "nouveau",
        } satisfies Intervention;
      }),
      erreur: null,
    };
  } catch (e) {
    return { donnees: [], erreur: message(e) };
  }
}
