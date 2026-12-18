/**
 * Suivi des commandes, selon le protocole de suivi client du 14/12/2026.
 *
 * Premiere partie de cette application qui ECRIT. Odoo reste en lecture
 * seule — c'est une regle posee apres l'incident des numeros FACT/MAT en
 * novembre — mais cette donnee-la n'existe nulle part dans Odoo : elle est a
 * nous, et elle vit dans Supabase.
 *
 * La cle est le NUMERO DE COMMANDE. Le protocole nomme son etape 2
 * « Fabrication et obtention du n° de chassis » : le chassis est un evenement
 * du parcours, pas son identifiant. Un suivi accroche au chassis ne saurait
 * pas representer l'etape 1.
 */

const URL = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const CLE = process.env.SUPABASE_KEY ?? "";

export type Etape = {
  etape: number;
  libelle: string;
  dureeJours: number | null;
  messageType: string;
};

export type EtatCommande = {
  commande: string;
  etape: number;
  etapeLibelle: string;
  dureeIndicative: number | null;
  dateEtape: string;
  joursDansEtape: number;
  chassis: string | null;
  conteneur: string | null;
  note: string | null;
  dernierContact: string | null;
  dernierCanal: string | null;
  joursDepuisContact: number | null;
  /** L'etape dure plus longtemps que sa duree indicative. */
  enRetard: boolean;
  /** Plus de 15 jours sans contact pendant le dedouanement. */
  silenceDedouanement: boolean;
};

export type PassageEtape = {
  id: number;
  etape: number;
  libelle: string;
  dateEtape: string;
  chassis: string | null;
  conteneur: string | null;
  note: string | null;
  saisiPar: string | null;
};

export type Contact = {
  id: number;
  etape: number | null;
  dateContact: string;
  canal: string | null;
  resume: string | null;
  saisiPar: string | null;
};

export class SuiviIndisponible extends Error {
  constructor(public readonly raison: string) {
    super(`Suivi indisponible : ${raison}`);
    this.name = "SuiviIndisponible";
  }
}

function verifierConfiguration(): void {
  if (!URL || !CLE) {
    throw new SuiviIndisponible(
      "SUPABASE_URL et SUPABASE_KEY ne sont pas definis sur ce service."
    );
  }
}

const ENTETES = () => ({
  apikey: CLE,
  Authorization: `Bearer ${CLE}`,
  "Content-Type": "application/json",
});

async function lireRest<T>(chemin: string): Promise<T[]> {
  verifierConfiguration();
  let reponse: Response;
  try {
    reponse = await fetch(`${URL}/rest/v1/${chemin}`, {
      headers: ENTETES(),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new SuiviIndisponible(e instanceof Error ? e.message : "reseau");
  }
  if (!reponse.ok) {
    throw new SuiviIndisponible(`HTTP ${reponse.status} sur ${chemin}`);
  }
  return (await reponse.json()) as T[];
}

async function ecrireRest(table: string, corps: unknown): Promise<void> {
  verifierConfiguration();
  let reponse: Response;
  try {
    reponse = await fetch(`${URL}/rest/v1/${table}`, {
      method: "POST",
      headers: { ...ENTETES(), Prefer: "return=minimal" },
      body: JSON.stringify(corps),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new SuiviIndisponible(e instanceof Error ? e.message : "reseau");
  }
  if (!reponse.ok) {
    const detail = await reponse.text().catch(() => "");
    throw new SuiviIndisponible(`HTTP ${reponse.status} — ${detail.slice(0, 200)}`);
  }
}

/** Les douze etapes du protocole, avec leurs durees indicatives. */
export async function referentiel(): Promise<Etape[]> {
  const lignes = await lireRest<{
    etape: number; libelle: string; duree_jours: number | null; message_type: string | null;
  }>("alpha_suivi_referentiel?select=etape,libelle,duree_jours,message_type&order=etape");
  return lignes.map((l) => ({
    etape: l.etape,
    libelle: l.libelle,
    dureeJours: l.duree_jours,
    messageType: l.message_type ?? "",
  }));
}

type EtatBrut = {
  commande: string; etape: number; etape_libelle: string;
  duree_indicative: number | null; date_etape: string; jours_dans_etape: number;
  chassis: string | null; conteneur: string | null; note: string | null;
  dernier_contact: string | null; dernier_canal: string | null;
  jours_depuis_contact: number | null;
  en_retard: boolean; silence_dedouanement: boolean;
};

const versEtat = (l: EtatBrut): EtatCommande => ({
  commande: l.commande,
  etape: l.etape,
  etapeLibelle: l.etape_libelle,
  dureeIndicative: l.duree_indicative,
  dateEtape: l.date_etape,
  joursDansEtape: l.jours_dans_etape,
  chassis: l.chassis,
  conteneur: l.conteneur,
  note: l.note,
  dernierContact: l.dernier_contact,
  dernierCanal: l.dernier_canal,
  joursDepuisContact: l.jours_depuis_contact,
  enRetard: l.en_retard,
  silenceDedouanement: l.silence_dedouanement,
});

/**
 * L'etat de toutes les commandes suivies.
 *
 * Trie pour que ce qui demande une action remonte : d'abord le silence
 * pendant le dedouanement, puis le retard, puis l'anciennete dans l'etape.
 */
export async function etatDesCommandes(): Promise<EtatCommande[]> {
  const lignes = await lireRest<EtatBrut>(
    "alpha_suivi_etat?select=*&order=silence_dedouanement.desc,en_retard.desc,jours_dans_etape.desc"
  );
  return lignes.map(versEtat);
}

/** L'etat d'une commande precise, ou null si elle n'est pas suivie. */
export async function etatCommande(commande: string): Promise<EtatCommande | null> {
  const lignes = await lireRest<EtatBrut>(
    `alpha_suivi_etat?select=*&commande=eq.${encodeURIComponent(commande)}`
  );
  return lignes.length > 0 ? versEtat(lignes[0]) : null;
}

/** L'historique complet d'une commande, du plus recent au plus ancien. */
export async function historique(commande: string): Promise<PassageEtape[]> {
  const lignes = await lireRest<{
    id: number; etape: number; date_etape: string; chassis: string | null;
    conteneur: string | null; note: string | null; saisi_par: string | null;
    alpha_suivi_referentiel: { libelle: string } | null;
  }>(
    "alpha_suivi_etapes?select=id,etape,date_etape,chassis,conteneur,note,saisi_par," +
      "alpha_suivi_referentiel(libelle)" +
      `&commande=eq.${encodeURIComponent(commande)}&order=date_etape.desc,id.desc`
  );
  return lignes.map((l) => ({
    id: l.id,
    etape: l.etape,
    libelle: l.alpha_suivi_referentiel?.libelle ?? `Etape ${l.etape}`,
    dateEtape: l.date_etape,
    chassis: l.chassis,
    conteneur: l.conteneur,
    note: l.note,
    saisiPar: l.saisi_par,
  }));
}

/** Les contacts consignes pour une commande. */
export async function contacts(commande: string): Promise<Contact[]> {
  const lignes = await lireRest<{
    id: number; etape: number | null; date_contact: string; canal: string | null;
    resume: string | null; saisi_par: string | null;
  }>(
    "alpha_suivi_contacts?select=id,etape,date_contact,canal,resume,saisi_par" +
      `&commande=eq.${encodeURIComponent(commande)}&order=date_contact.desc,id.desc`
  );
  return lignes.map((l) => ({
    id: l.id,
    etape: l.etape,
    dateContact: l.date_contact,
    canal: l.canal,
    resume: l.resume,
    saisiPar: l.saisi_par,
  }));
}

/**
 * Enregistre le franchissement d'une etape.
 *
 * On ajoute une ligne, on ne modifie jamais la precedente : l'historique est
 * le coeur du dispositif. Savoir qu'une commande est au dedouanement est
 * utile ; savoir depuis combien de jours l'est beaucoup plus.
 */
export async function enregistrerEtape(entree: {
  commande: string;
  etape: number;
  dateEtape?: string;
  chassis?: string;
  conteneur?: string;
  note?: string;
  saisiPar?: string;
}): Promise<void> {
  const commande = entree.commande.trim();
  if (!commande) throw new SuiviIndisponible("numero de commande vide");
  if (!Number.isInteger(entree.etape) || entree.etape < 1 || entree.etape > 12) {
    throw new SuiviIndisponible("etape hors du protocole (1 a 12)");
  }
  await ecrireRest("alpha_suivi_etapes", {
    commande,
    etape: entree.etape,
    ...(entree.dateEtape ? { date_etape: entree.dateEtape } : {}),
    chassis: entree.chassis?.trim() || null,
    conteneur: entree.conteneur?.trim() || null,
    note: entree.note?.trim() || null,
    saisi_par: entree.saisiPar?.trim() || null,
  });
}

/**
 * Consigne un contact client.
 *
 * Le protocole l'exige : « consigner dans le dossier du client chaque message
 * envoye, la date et l'etape ». C'est aussi la preuve le jour ou un client
 * affirme n'avoir jamais ete informe — ce que font deux des quatre
 * contentieux connus.
 */
export async function enregistrerContact(entree: {
  commande: string;
  etape?: number;
  dateContact?: string;
  canal?: string;
  resume?: string;
  saisiPar?: string;
}): Promise<void> {
  const commande = entree.commande.trim();
  if (!commande) throw new SuiviIndisponible("numero de commande vide");
  await ecrireRest("alpha_suivi_contacts", {
    commande,
    etape: entree.etape ?? null,
    ...(entree.dateContact ? { date_contact: entree.dateContact } : {}),
    canal: entree.canal?.trim() || null,
    resume: entree.resume?.trim() || null,
    saisi_par: entree.saisiPar?.trim() || null,
  });
}
