import Link from "next/link";
import { chercherClients, clientsParDossier, clientsParIds, type ResultatClient } from "@/lib/client";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";

export const dynamic = "force-dynamic";

/**
 * La recherche de clients — une seule barre pour tout.
 *
 * Aujourd'hui chaque donnee a son propre point d'entree et personne ne sait
 * lequel utiliser. Ici, un nom, un telephone, un chassis, une commande ou un
 * numero FACT/MAT menent au meme endroit : la fiche du client concerne.
 *
 * Les doublons sont signales des la liste. Ouvrir la mauvaise fiche montre
 * zero achat et fait croire que le client est nouveau — c'est exactement ce
 * qui s'est produit avec la fiche « 655537303 », qui etait en fait le
 * telephone de DJAPA NYANJO saisi dans le champ nom.
 */
export default async function Clients(
  { searchParams }: { searchParams: Promise<{ q?: string }> }
) {
  const { q } = await searchParams;
  const terme = (q ?? "").trim();

  let resultats: ResultatClient[] = [];
  let panne: string | null = null;

  if (terme) {
    try {
      resultats = await chercherClients(terme);

      // Rien par nom ou telephone : c'est peut-etre un chassis, une commande
      // ou un numero de facture materielle. On remonte alors au client.
      if (resultats.length === 0) {
        resultats = await clientsParIds(await clientsParDossier(terme));
      }
    } catch (e) {
      if (e instanceof OdooIndisponible) panne = e.raison;
      else if (e instanceof OdooErreur) panne = e.message;
      else panne = e instanceof Error ? e.message : "Erreur inconnue";
    }
  }

  // Un meme numero partage par plusieurs fiches = doublon probable.
  const parNumero = new Map<string, number>();
  for (const r of resultats) {
    const n = r.telephone.replace(/\D/g, "").slice(-9);
    if (n) parNumero.set(n, (parNumero.get(n) ?? 0) + 1);
  }

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>Clients</h1>
        <span className="sous">nom · telephone · chassis · commande · FACT/MAT</span>
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/">← Toutes les factures materielles</Link>
      </p>

      <form className="recherche" method="get">
        <input
          type="search"
          name="q"
          defaultValue={terme}
          placeholder="Nom, telephone, chassis, commande, FACT/MAT…"
          autoFocus
        />
        <button type="submit">Chercher</button>
      </form>

      {panne ? (
        <div className="panne">
          <strong>Odoo injoignable</strong>
          <br />
          {panne}
        </div>
      ) : null}

      {terme && !panne ? (
        resultats.length === 0 ? (
          <p className="vide">Aucun client pour « {terme} ».</p>
        ) : (
          <div className="carte">
            <h2>
              {resultats.length} client{resultats.length > 1 ? "s" : ""}
            </h2>
            <div className="defilement">
              <table>
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Telephone</th>
                    <th>Ville</th>
                    <th>Achats</th>
                  </tr>
                </thead>
                <tbody>
                  {resultats.map((r) => {
                    const n = r.telephone.replace(/\D/g, "").slice(-9);
                    const double = n ? (parNumero.get(n) ?? 0) > 1 : false;
                    return (
                      <tr key={r.id}>
                        <td>
                          <Link href={`/client/${r.id}`}>{r.nom}</Link>
                          {r.societe ? (
                            <div className="detail">{r.societe}</div>
                          ) : null}
                          {double ? (
                            <div>
                              <span className="pastille alerte">
                                doublon probable
                              </span>
                            </div>
                          ) : null}
                        </td>
                        <td className="mono">{r.telephone || "—"}</td>
                        <td>{r.ville || "—"}</td>
                        <td className="chiffre">{r.nbAchats}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="detail">
              Toutes les fiches sont affichees, y compris les tests et les
              doublons. Le tri viendra plus tard.
            </p>
          </div>
        )
      ) : null}
    </main>
  );
}
