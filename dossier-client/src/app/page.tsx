import Link from "next/link";
import { listerDossiers, type LigneListe } from "@/lib/liste";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";
import { lienPdf } from "@/lib/rapport";

export const dynamic = "force-dynamic";

export default async function Liste({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const recherche = q ?? "";

  let lignes: LigneListe[] = [];
  let panne: string | null = null;

  try {
    lignes = await listerDossiers(recherche);
  } catch (e) {
    if (e instanceof OdooIndisponible) {
      panne = `${e.raison}. Reessaie dans quelques minutes.`;
    } else if (e instanceof OdooErreur) {
      panne = e.message;
    } else {
      panne = e instanceof Error ? e.message : "Erreur inconnue";
    }
  }

  const pretes = lignes.filter((l) => l.manques.length === 0).length;

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>Factures materielles</h1>
        {lignes.length > 0 ? (
          <span className="sous">
            {pretes} prete{pretes > 1 ? "s" : ""} sur {lignes.length}
          </span>
        ) : null}
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/clients">Chercher un client →</Link>{" · "}<Link href="/suivi">Suivi des commandes →</Link>{" · "}<Link href="/transit">Transit maritime →</Link>
      </p>

      <form className="recherche" action="/" method="get">
        <input
          type="text"
          name="q"
          defaultValue={recherche}
          placeholder="Nom du client, numero de chassis ou commande"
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

      {!panne && lignes.length === 0 ? (
        <p className="vide">
          {recherche ? "Aucun dossier ne correspond." : "Aucun bon de livraison."}
        </p>
      ) : null}

      {lignes.length > 0 ? (
        <div className="carte">
          <div className="defilement">
            <table>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Vehicule</th>
                  <th>Livre le</th>
                  <th>Facture materielle</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lignes.map((l) => {
                  const prete = l.manques.length === 0;
                  return (
                    <tr key={l.pickingId}>
                      <td>
                        <Link href={`/dossier/${l.pickingId}`}>{l.client || "—"}</Link>
                      </td>
                      <td>
                        {l.vehicule}
                        {l.chassis ? <div className="detail mono">{l.chassis}</div> : null}
                      </td>
                      <td className="chiffre">
                        {l.livreLe || <span className="detail">pas encore</span>}
                      </td>
                      <td>
                        {prete ? (
                          <span className="mono">{l.numero}</span>
                        ) : (
                          <>
                            <span className={l.annule ? "pastille ko" : "pastille alerte"}>
                              {l.annule ? "annule" : "incomplet"}
                            </span>
                            <div className="detail">{l.manques.join(" · ")}</div>
                          </>
                        )}
                      </td>
                      <td>
                        {prete ? (
                          <a
                            className="bouton-pdf"
                            href={lienPdf(l.pickingId)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Telecharger
                          </a>
                        ) : (
                          <Link href={`/dossier/${l.pickingId}`} className="detail">
                            Voir
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </main>
  );
}
