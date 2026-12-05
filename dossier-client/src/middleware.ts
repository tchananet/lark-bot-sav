import { NextResponse, type NextRequest } from "next/server";
import { NOM_COOKIE, jetonAttendu } from "@/lib/session";

/**
 * Tout est derriere le mot de passe partage, sauf la page de connexion elle-meme
 * et la route qui la traite. L'API /api/controles est protegee par un jeton
 * separe (en-tete X-Jeton-Bot) pour que le bot Lark puisse l'appeler sans cookie.
 */
export async function middleware(requete: NextRequest) {
  const chemin = requete.nextUrl.pathname;

  if (chemin.startsWith("/connexion") || chemin.startsWith("/api/connexion")) {
    return NextResponse.next();
  }

  // Appels machine (bot Lark) : jeton d'en-tete, pas de cookie.
  if (chemin.startsWith("/api/")) {
    const jetonBot = process.env.BOT_TOKEN;
    if (jetonBot && requete.headers.get("x-jeton-bot") === jetonBot) {
      return NextResponse.next();
    }
  }

  const attendu = await jetonAttendu();
  if (!attendu) {
    // Mauvaise configuration : on refuse plutot que d'ouvrir en grand.
    return new NextResponse(
      "Configuration incomplete : APP_PASSWORD et SESSION_SECRET doivent etre definis.",
      { status: 500 }
    );
  }

  if (requete.cookies.get(NOM_COOKIE)?.value === attendu) {
    return NextResponse.next();
  }

  if (chemin.startsWith("/api/")) {
    return NextResponse.json({ erreur: "Non autorise" }, { status: 401 });
  }

  const vers = requete.nextUrl.clone();
  vers.pathname = "/connexion";
  vers.searchParams.set("suite", chemin);
  return NextResponse.redirect(vers);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
