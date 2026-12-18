/**
 * L'acces a notre base — la donnee qui n'existe pas dans Odoo.
 *
 * Extrait de `suivi.ts` le jour ou le transit a eu besoin des memes
 * fonctions : deux copies de la meme requete HTTP auraient fini par diverger
 * sur un detail (le timeout, un en-tete), et ce genre d'ecart ne se voit
 * qu'en production.
 */

const URL = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const CLE = process.env.SUPABASE_KEY ?? "";

export class BaseIndisponible extends Error {
  constructor(public readonly raison: string) {
    super(`Base indisponible : ${raison}`);
    this.name = "BaseIndisponible";
  }
}

/**
 * Notre base est-elle seulement branchee ?
 *
 * Distinguer « pas configuree » de « vide » n'est pas un detail : le 18/12/2026
 * les 29 rattachements importes etaient bien en base, mais le service tournait
 * sans SUPABASE_URL ni SUPABASE_KEY. Les pages affichaient « aucune donnee » et
 * tout le monde l'a cru, moi le premier. Une absence de configuration doit se
 * voir, pas se confondre avec une absence de donnees.
 */
export function baseConfiguree(): boolean {
  return Boolean(URL && CLE);
}

function verifierConfiguration(): void {
  if (!URL || !CLE) {
    throw new BaseIndisponible(
      "SUPABASE_URL et SUPABASE_KEY ne sont pas definis sur ce service."
    );
  }
}

const ENTETES = () => ({
  apikey: CLE,
  Authorization: `Bearer ${CLE}`,
  "Content-Type": "application/json",
});

export async function lireRest<T>(chemin: string): Promise<T[]> {
  verifierConfiguration();
  let reponse: Response;
  try {
    reponse = await fetch(`${URL}/rest/v1/${chemin}`, {
      headers: ENTETES(),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new BaseIndisponible(e instanceof Error ? e.message : "reseau");
  }
  if (!reponse.ok) {
    throw new BaseIndisponible(`HTTP ${reponse.status} sur ${chemin}`);
  }
  return (await reponse.json()) as T[];
}

export async function ecrireRest(
  table: string,
  corps: unknown,
  /**
   * Resolution de conflit. `alpha_transit_declaration` a une contrainte
   * d'unicite sur (bl, commande) : redeclarer la meme paire doit etre sans
   * effet, pas une erreur rouge a l'ecran.
   */
  options: { surConflit?: string } = {}
): Promise<void> {
  verifierConfiguration();
  const entetes: Record<string, string> = {
    ...ENTETES(),
    Prefer: options.surConflit
      ? "return=minimal,resolution=merge-duplicates"
      : "return=minimal",
  };
  const requete = options.surConflit
    ? `${table}?on_conflict=${options.surConflit}`
    : table;

  let reponse: Response;
  try {
    reponse = await fetch(`${URL}/rest/v1/${requete}`, {
      method: "POST",
      headers: entetes,
      body: JSON.stringify(corps),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new BaseIndisponible(e instanceof Error ? e.message : "reseau");
  }
  if (!reponse.ok) {
    const detail = await reponse.text().catch(() => "");
    throw new BaseIndisponible(`HTTP ${reponse.status} — ${detail.slice(0, 200)}`);
  }
}
