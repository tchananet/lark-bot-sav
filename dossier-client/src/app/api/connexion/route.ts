import { NextResponse, type NextRequest } from "next/server";
import { NOM_COOKIE, jetonAttendu, motDePasseValide } from "@/lib/session";

/**
 * Jamais de cache ni de prerendu : cette route lit Odoo en direct.
 *
 * Sans cette ligne, Next considere qu'une route `GET()` sans parametre est
 * statique et l'EXECUTE pendant le build — ou Odoo est injoignable. C'est ce
 * qui a fait echouer le build du 05/12/2026 sur « Collecting page data ».
 */
export const dynamic = "force-dynamic";

export async function POST(requete: NextRequest) {
  const formulaire = await requete.formData();
  const saisie = String(formulaire.get("motdepasse") ?? "");
  const suiteBrute = String(formulaire.get("suite") ?? "/");

  // On ne redirige que vers un chemin interne, jamais vers une URL fournie.
  const suite = suiteBrute.startsWith("/") && !suiteBrute.startsWith("//") ? suiteBrute : "/";

  // Redirections RELATIVES : derriere Nginx Proxy Manager, `requete.url` porte
  // le nom interne du conteneur (http://<id>:3000), ce qui enverrait
  // l'utilisateur dans le vide. Un Location relatif est resolu par le
  // navigateur contre l'URL publique.
  if (!(await motDePasseValide(saisie))) {
    const parametres = new URLSearchParams({ erreur: "1", suite });
    return new NextResponse(null, {
      status: 303,
      headers: { Location: `/connexion?${parametres}` },
    });
  }

  const jeton = await jetonAttendu();
  if (!jeton) {
    return new NextResponse("Configuration incomplete.", { status: 500 });
  }

  const reponse = new NextResponse(null, { status: 303, headers: { Location: suite } });
  reponse.cookies.set(NOM_COOKIE, jeton, {
    httpOnly: true,
    sameSite: "lax",
    secure: requete.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 60 * 60 * 12, // 12 h : une journee de travail
  });
  return reponse;
}
