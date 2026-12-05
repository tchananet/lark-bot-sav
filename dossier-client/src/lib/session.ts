/**
 * Porte d'entree : un seul mot de passe partage pour toute l'equipe.
 *
 * Ce n'est pas de l'authentification — il n'y a pas de comptes, pas de roles,
 * et le journal ne dira jamais qui a consulte quoi. C'est un verrou pour que
 * le carnet clients ne soit pas en libre acces a qui tombe sur l'URL.
 * Le jour ou il faudra savoir qui a fait quoi, il faudra de vrais comptes.
 */

const NOM_COOKIE = "dossier_client_session";

async function sha256(texte: string): Promise<string> {
  const octets = new TextEncoder().encode(texte);
  const empreinte = await crypto.subtle.digest("SHA-256", octets);
  return Array.from(new Uint8Array(empreinte))
    .map((o) => o.toString(16).padStart(2, "0"))
    .join("");
}

/** Valeur attendue du cookie. Change si le mot de passe ou le secret change. */
export async function jetonAttendu(): Promise<string | null> {
  const mdp = process.env.APP_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  if (!mdp || !secret) return null;
  return sha256(`${mdp}::${secret}`);
}

export async function motDePasseValide(saisie: string): Promise<boolean> {
  const mdp = process.env.APP_PASSWORD;
  if (!mdp) return false;
  // Comparaison a temps constant sur les empreintes plutot que sur le clair.
  const [a, b] = await Promise.all([sha256(saisie), sha256(mdp)]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export { NOM_COOKIE };
