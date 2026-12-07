/**
 * Telechargement du PDF de la facture materielle, cote serveur.
 *
 * Pourquoi ce fichier existe. Jusqu'ici la console ne faisait que donner un
 * LIEN vers le rapport Odoo (voir rapport.ts) : la personne cliquait, et son
 * propre navigateur — deja connecte a Odoo — recuperait le document. Simple,
 * et aucun identifiant Odoo n'etait implique.
 *
 * Mais le bot Lark n'a pas de navigateur ni de session. Pour deposer le
 * fichier dans la conversation, il faut que quelqu'un recupere les octets, et
 * ce quelqu'un ne peut etre que la console : c'est elle qui detient
 * ODOO_USER / ODOO_PASSWORD. Le bot, lui, ne connait qu'ODOO_URL.
 *
 * Le rendu d'un rapport n'est PAS accessible en JSON-RPC : la methode
 * `_render_qweb_pdf` commence par un souligne, et Odoo refuse d'appeler par
 * RPC toute methode privee. Il faut donc passer par le controleur web
 * `/report/pdf/...`, qui exige un cookie de session. D'ou l'ouverture d'une
 * session web ici, en plus du JSON-RPC d'odoo.ts.
 *
 * Piege a connaitre : quand la session est invalide, Odoo ne renvoie PAS une
 * erreur HTTP — il renvoie son ecran de connexion en HTML avec un code 200.
 * On verifie donc le type de contenu, et on ne se contente jamais du statut.
 */

import { OdooIndisponible, OdooErreur } from "./odoo";
import { NOM_RAPPORT } from "./rapport";

const URL_ODOO = (process.env.ODOO_URL ?? "").replace(/\/+$/, "");
const BASE = process.env.ODOO_DB ?? "";
const LOGIN = process.env.ODOO_USER ?? "";
const MOT_DE_PASSE = process.env.ODOO_PASSWORD ?? "";

/** Cookie de session web, garde entre deux appels. */
let sessionEnCache: string | null = null;

function extraireSessionId(reponse: Response): string | null {
  // getSetCookie() rend un tableau : il peut y avoir plusieurs Set-Cookie, et
  // un simple get() les concatenerait en une chaine ambigue.
  const entetes =
    typeof reponse.headers.getSetCookie === "function"
      ? reponse.headers.getSetCookie()
      : [reponse.headers.get("set-cookie") ?? ""];

  for (const brut of entetes) {
    const trouve = /session_id=([^;]+)/.exec(brut ?? "");
    if (trouve) return trouve[1];
  }
  return null;
}

async function ouvrirSession(): Promise<string> {
  if (!URL_ODOO || !BASE || !LOGIN || !MOT_DE_PASSE) {
    throw new OdooErreur(
      "Configuration incomplete : verifie ODOO_URL, ODOO_DB, ODOO_USER et ODOO_PASSWORD."
    );
  }

  let reponse: Response;
  try {
    reponse = await fetch(`${URL_ODOO}/web/session/authenticate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "call",
        params: { db: BASE, login: LOGIN, password: MOT_DE_PASSE },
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

  const session = extraireSessionId(reponse);
  if (!session) {
    throw new OdooErreur(
      "Odoo n'a pas ouvert de session web : verifie ODOO_USER / ODOO_PASSWORD."
    );
  }
  sessionEnCache = session;
  return session;
}

async function telechargerAvec(session: string, pickingId: number): Promise<Response> {
  try {
    return await fetch(`${URL_ODOO}/report/pdf/${NOM_RAPPORT}/${pickingId}`, {
      headers: { Cookie: `session_id=${session}` },
      cache: "no-store",
      // Le rendu QWeb d'Odoo peut etre lent : wkhtmltopdf prend plusieurs
      // secondes sur un rapport Studio charge en images.
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    throw new OdooIndisponible(
      m.includes("timeout") || m.includes("abort") ? "delai depasse (60 s)" : m
    );
  }
}

function estUnPdf(reponse: Response): boolean {
  return (reponse.headers.get("content-type") ?? "").includes("application/pdf");
}

/**
 * Rend les octets du PDF du rapport « Transfert » pour un bon de livraison.
 *
 * Une seconde tentative est faite avec une session neuve si la premiere ne
 * rend pas un PDF : c'est le symptome d'un cookie expire, et il expire
 * forcement un jour.
 */
export async function telechargerPdfFacture(pickingId: number): Promise<Uint8Array> {
  let session = sessionEnCache ?? (await ouvrirSession());
  let reponse = await telechargerAvec(session, pickingId);

  if (!estUnPdf(reponse)) {
    sessionEnCache = null;
    session = await ouvrirSession();
    reponse = await telechargerAvec(session, pickingId);
  }

  if (reponse.status === 530 || reponse.status >= 502) {
    throw new OdooIndisponible(`le serveur a repondu ${reponse.status}`);
  }

  if (!estUnPdf(reponse)) {
    throw new OdooErreur(
      `Odoo n'a pas rendu de PDF (type « ${reponse.headers.get("content-type") ?? "inconnu"} », ` +
        `HTTP ${reponse.status}). Le rapport ou le transfert est peut-etre introuvable.`
    );
  }

  const octets = new Uint8Array(await reponse.arrayBuffer());
  if (octets.length === 0) {
    throw new OdooErreur("Odoo a rendu un PDF vide.");
  }
  return octets;
}

/**
 * Nom de fichier lisible, construit sur le numero de facture materielle.
 *
 * « FACT/MAT 260070 » donne « FACT-MAT-260070.pdf » : les barres obliques sont
 * interdites dans un nom de fichier, et Lark affiche ce nom tel quel dans la
 * conversation.
 */
export function nomFichierFacture(numero: string, pickingId: number): string {
  const propre = (numero || "").trim().replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return propre ? `${propre}.pdf` : `facture-materielle-${pickingId}.pdf`;
}
