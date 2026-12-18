import Link from "next/link";
import { referentiel, SuiviIndisponible, type Etape } from "@/lib/suivi";
import { FormulaireEtape, FormulaireContact } from "./formulaires";

export const dynamic = "force-dynamic";

/**
 * La saisie : franchir une etape, ou consigner un contact client.
 *
 * Les douze etapes viennent de la table referentiel et non du code : les
 * durees sont celles de la Direction Commerciale et elles bougeront. Le
 * protocole dit lui-meme que la fabrication et le transit maritime sont
 * « a confirmer avec le constructeur et l'armateur ».
 */
export default async function Saisie(
  { searchParams }: { searchParams: Promise<{ commande?: string }> }
) {
  const { commande } = await searchParams;
  let etapes: Etape[] = [];
  let panne: string | null = null;

  try {
    etapes = await referentiel();
  } catch (e) {
    panne = e instanceof SuiviIndisponible ? e.raison
      : e instanceof Error ? e.message : "Erreur inconnue";
  }

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>Saisie du suivi</h1>
        <span className="sous">protocole de suivi client</span>
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/suivi">← Tableau de suivi</Link>
      </p>

      {panne ? (
        <div className="panne">
          <strong>Suivi injoignable</strong>
          <br />
          {panne}
          <p className="detail">
            Verifier SUPABASE_URL et SUPABASE_KEY sur le service dossier-client.
          </p>
        </div>
      ) : (
        <>
          <FormulaireEtape etapes={etapes} commande={commande ?? ""} />
          <FormulaireContact etapes={etapes} commande={commande ?? ""} />
        </>
      )}
    </main>
  );
}
