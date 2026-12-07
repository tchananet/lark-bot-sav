/**
 * Client Odoo JSON-RPC.
 *
 * Volontairement minimal : pas de dependance externe, pas de cache persistant.
 * Le serveur Odoo d'Alpha Motors est derriere un tunnel Cloudflare qui est
 * tombe deux fois en 24h (erreur 1033). Toute erreur reseau est donc traduite
 * en OdooIndisponible, que les pages affichent proprement au lieu de planter.
 */

const URL_ODOO = process.env.ODOO_URL ?? "";
const BASE = process.env.ODOO_DB ?? "";
const LOGIN = process.env.ODOO_USER ?? "";
const MOT_DE_PASSE = process.env.ODOO_PASSWORD ?? "";

export class OdooIndisponible extends Error {
  constructor(public readonly raison: string) {
    super(`Odoo injoignable : ${raison}`);
    this.name = "OdooIndisponible";
  }
}

export class OdooErreur extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OdooErreur";
  }
}

type ReponseRpc = {
  result?: unknown;
  error?: { message?: string; data?: { message?: string; name?: string } };
};

async function appel(service: string, method: string, args: unknown[]): Promise<unknown> {
  if (!URL_ODOO || !BASE || !LOGIN || !MOT_DE_PASSE) {
    throw new OdooErreur(
      "Configuration incomplete : verifie ODOO_URL, ODOO_DB, ODOO_USER et ODOO_PASSWORD."
    );
  }

  let reponse: Response;
  try {
    reponse = await fetch(`${URL_ODOO}/jsonrpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "call",
        params: { service, method, args },
        id: Date.now(),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    throw new OdooIndisponible(
      m.includes("timeout") || m.includes("abort") ? "delai depasse (20 s)" : m
    );
  }

  // 530 = tunnel Cloudflare injoignable. 502/503/504 = serveur arrete ou en reboot.
  if (reponse.status === 530 || reponse.status === 502 || reponse.status === 503 || reponse.status === 504) {
    throw new OdooIndisponible(
      reponse.status === 530
        ? "tunnel Cloudflare injoignable (erreur 1033) — le serveur ne repond plus"
        : `le serveur a repondu ${reponse.status}`
    );
  }

  let charge: ReponseRpc;
  try {
    charge = (await reponse.json()) as ReponseRpc;
  } catch {
    throw new OdooIndisponible(`reponse illisible (HTTP ${reponse.status})`);
  }

  if (charge.error) {
    const detail = charge.error.data?.message ?? charge.error.message ?? "erreur inconnue";
    throw new OdooErreur(detail);
  }
  return charge.result;
}

let uidEnCache: number | null = null;

async function uid(): Promise<number> {
  if (uidEnCache !== null) return uidEnCache;
  const resultat = await appel("common", "login", [BASE, LOGIN, MOT_DE_PASSE]);
  if (typeof resultat !== "number" || resultat === 0) {
    throw new OdooErreur(
      "Authentification Odoo refusee. Verifie ODOO_USER / ODOO_PASSWORD et que l'utilisateur est actif."
    );
  }
  uidEnCache = resultat;
  return resultat;
}

/**
 * Lecture generique.
 *
 * Il n'existe volontairement AUCUNE fonction d'ecriture de champ dans ce
 * fichier. Les deux seules ecritures possibles sont `lancerAction` et
 * `posterMessage` ci-dessous — on ne peut donc pas poser un numero de facture
 * materielle a la main depuis cette app, meme par accident. Voir l'incident du
 * 24/11/2026 : un `max + 1` ecrit directement a cree deux doublons parce qu'il
 * ignorait le compteur de la sequence Odoo.
 */
export async function lire<T = Record<string, unknown>>(
  modele: string,
  domaine: unknown[],
  champs: string[],
  options: { limit?: number; order?: string; offset?: number } = {}
): Promise<T[]> {
  const id = await uid();
  const resultat = await appel("object", "execute_kw", [
    BASE,
    id,
    MOT_DE_PASSE,
    modele,
    "search_read",
    [domaine, champs],
    {
      limit: options.limit ?? 80,
      offset: options.offset ?? 0,
      ...(options.order ? { order: options.order } : {}),
    },
  ]);
  return (Array.isArray(resultat) ? resultat : []) as T[];
}

export async function compter(modele: string, domaine: unknown[]): Promise<number> {
  const id = await uid();
  const resultat = await appel("object", "execute_kw", [
    BASE,
    id,
    MOT_DE_PASSE,
    modele,
    "search_count",
    [domaine],
  ]);
  return typeof resultat === "number" ? resultat : 0;
}

/**
 * Lance une action serveur Odoo (`ir.actions.server.run`) sur un enregistrement.
 *
 * C'est le SEUL chemin autorise pour attribuer un numero de facture materielle :
 * l'action 1288 « Creer Code de Facture Materielle » appelle
 * `ir.sequence.next_by_code`, qui tire un numero de facon atomique et fait
 * avancer le compteur. Deux appels simultanes ne peuvent donc pas obtenir le
 * meme numero — ce qu'un calcul cote app ne sait pas garantir.
 *
 * L'action est idempotente par construction : son code commence par
 * `if not record.x_studio_numero_facture_materielle`, donc la relancer sur un
 * transfert deja numerote ne consomme rien.
 */
export async function lancerAction(
  idAction: number,
  modele: string,
  idEnregistrement: number
): Promise<void> {
  const id = await uid();
  await appel("object", "execute_kw", [
    BASE,
    id,
    MOT_DE_PASSE,
    "ir.actions.server",
    "run",
    [[idAction]],
    {
      context: {
        active_model: modele,
        active_id: idEnregistrement,
        active_ids: [idEnregistrement],
      },
    },
  ]);
}

/**
 * Poste un message dans le chatter d'un enregistrement.
 *
 * Sert a tracer QUI a demande l'action : Odoo enregistrera le compte de service
 * comme auteur technique, le message dit la vraie personne. On prefere le
 * chatter a un champ dedie — c'est la piste d'audit que Odoo a deja, et ca
 * n'ajoute pas un champ de plus a un formulaire deja surcharge.
 */
export async function posterMessage(
  modele: string,
  idEnregistrement: number,
  corps: string
): Promise<void> {
  const id = await uid();
  await appel("object", "execute_kw", [
    BASE,
    id,
    MOT_DE_PASSE,
    modele,
    "message_post",
    [[idEnregistrement]],
    { body: corps, message_type: "comment" },
  ]);
}

/**
 * Numeros de serie (chassis) portes par des lignes de mouvement, par id de mouvement.
 *
 * Le chassis vit dans le LOT Odoo (`stock.move.line.lot_id`), pas dans le champ
 * texte `x_numero_serie` : c'est le lot qui fait foi chez Alpha Motors. Le champ
 * texte est un doublon Studio qui derive — il contenait par exemple
 * un VIN avec un O majuscule la ou le lot portait le meme numero avec un zero
 * avec un zero. Un VIN n'admet jamais les lettres I, O ni Q, donc le champ texte
 * avait tort. On lit le lot, et on garde le texte en secours.
 */
export async function chassisParMouvement(
  idsMouvement: number[]
): Promise<Map<number, string>> {
  const par = new Map<number, string>();
  if (idsMouvement.length === 0) return par;

  const lignes = await lire<{ move_id: Lien; lot_id: Lien }>(
    "stock.move.line",
    [["move_id", "in", idsMouvement], ["lot_id", "!=", false]],
    ["move_id", "lot_id"],
    { limit: 500 }
  );

  for (const l of lignes) {
    const id = idDe(l.move_id);
    const nom = nomDe(l.lot_id).trim();
    if (id !== null && nom && !par.has(id)) par.set(id, nom);
  }
  return par;
}

/**
 * Un numero de chassis plausible : 17 caracteres, sans I, O ni Q.
 *
 * La norme VIN exclut ces trois lettres pour qu'on ne les confonde pas avec 1 et
 * 0. Un numero qui en contient vient forcement d'une saisie manuelle fautive —
 * ou d'un lot provisoire du genre « TEST CLIENT 1 ».
 */
export function chassisPlausible(valeur: string): boolean {
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(valeur.trim().toUpperCase());
}

/**
 * Un devis de REPARATION (garage), reconnu a son numero R000xx.
 *
 * Ces devis sortent de la sequence `sale.order.reparation`, distincte de la
 * sequence des ventes (S00xxx). Le piege : les produits garage sont declares
 * `consu` et non `service`, et Odoo cree donc un bon de livraison pour une
 * reparation. Constate le 07/12/2026 sur AMC/OUT/00144 (« Reparation
 * vehicule », devis R00006) et AMC/OUT/00190 (« reparation des deux sieges
 * rotatifs », devis R00020) : tous deux figuraient dans la liste d'attente des
 * factures materielles, et la console etait prete a leur attribuer un numero.
 *
 * Une facture materielle accompagne un VEHICULE LIVRE, pas une vidange. Ces
 * transferts sont donc exclus partout, liste comme fiche.
 *
 * On lit le nom vivant de la commande (`sale_id`) plutot que le champ texte
 * `origin` du transfert : `origin` est une copie figee au moment de la
 * creation, et on a vu des commandes renommees apres coup.
 */
export function estReparation(nomCommande: string): boolean {
  return /^R\d/.test(nomCommande.trim());
}

/** Les many2one d'Odoo arrivent sous la forme [id, "libelle"] ou false. */
export type Lien = [number, string] | false;

export const idDe = (l: Lien): number | null => (Array.isArray(l) ? l[0] : null);
export const nomDe = (l: Lien): string => (Array.isArray(l) ? l[1] : "");

export function formaterFcfa(montant: number | false | null | undefined): string {
  if (typeof montant !== "number") return "—";
  return `${montant.toLocaleString("fr-FR").replace(/ | /g, " ")} FCFA`;
}

export function formaterDate(valeur: string | false | null | undefined): string {
  if (!valeur || typeof valeur !== "string") return "—";
  const [date] = valeur.split(" ");
  const [a, m, j] = date.split("-");
  return a && m && j ? `${j}/${m}/${a}` : date;
}
