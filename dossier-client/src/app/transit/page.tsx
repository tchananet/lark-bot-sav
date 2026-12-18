import Link from "next/link";
import {
  dossiersBL, connaissementsHorsOdoo, declarationsLisibles, type DossierBL,
} from "@/lib/transit";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";
import { FormulaireRattachement } from "./formulaire";

export const dynamic = "force-dynamic";

/**
 * Le transit maritime, tel qu'Odoo le connait deja.
 *
 * Aucune saisie ici : tout vient de `x_dossier_transit_bl`. La colonne
 * « Commandes » n'est pas stockee, elle est DEDUITE a chaque affichage par la
 * chaine chassis → bon de livraison → commande. Quand elle est vide, ce n'est
 * pas une anomalie : le conteneur navigue, les vehicules ne sont pas encore
 * affectes.
 */
export default async function Transit() {
  let dossiers: DossierBL[] = [];
  let horsOdoo: { bl: string; commandes: string[] }[] = [];
  let panne: string | null = null;
  const sourdine = await declarationsLisibles();

  try {
    dossiers = await dossiersBL();
    horsOdoo = await connaissementsHorsOdoo();
  } catch (e) {
    if (e instanceof OdooIndisponible) panne = `${e.raison}. Reessaie dans quelques minutes.`;
    else if (e instanceof OdooErreur) panne = e.message;
    else panne = e instanceof Error ? e.message : "Erreur inconnue";
  }

  const rattaches = dossiers.filter((d) => d.commandes.length > 0).length;
  const vehicules = dossiers.reduce((n, d) => n + d.chassis.length, 0);

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>Transit maritime</h1>
        {dossiers.length > 0 ? (
          <span className="sous">
            {dossiers.length} connaissement{dossiers.length > 1 ? "s" : ""} ·{" "}
            {vehicules} vehicule{vehicules > 1 ? "s" : ""} · {rattaches} rattache
            {rattaches > 1 ? "s" : ""} a une commande
          </span>
        ) : null}
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/suivi">← Suivi des commandes</Link>
      </p>

      {sourdine ? (
        <div className="panne">
          <strong>Rattachements declares illisibles</strong>
          <br />
          {sourdine}
          <p className="detail">
            La colonne « Commandes » ci-dessous reste juste : elle est deduite
            d&apos;Odoo. Seules les declarations manquent a l&apos;appel.
          </p>
        </div>
      ) : null}

      {panne ? (
        <div className="panne">
          <strong>Odoo injoignable</strong>
          <br />
          {panne}
        </div>
      ) : null}

      {!panne && dossiers.length === 0 ? (
        <p className="vide">Aucun dossier de transit.</p>
      ) : null}

      {dossiers.length > 0 ? (
        <div className="carte">
          <div className="defilement">
            <table>
              <thead>
                <tr>
                  <th>Connaissement</th>
                  <th>Transporteur</th>
                  <th>Statut</th>
                  <th>Depart / ETA</th>
                  <th>Vehicules</th>
                  <th>Commandes</th>
                </tr>
              </thead>
              <tbody>
                {dossiers.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link href={`/transit/${encodeURIComponent(d.bl)}`} className="mono">
                        {d.bl || "—"}
                      </Link>
                      {d.conteneur ? (
                        <div className="detail mono">{d.conteneur}</div>
                      ) : null}
                    </td>
                    <td>{d.transporteur || "—"}</td>
                    <td>
                      {d.statut ? (
                        <>
                          {d.statut}
                          {d.etape !== null ? (
                            <div className="detail">etape {d.etape} du protocole</div>
                          ) : null}
                        </>
                      ) : (
                        <span className="detail">non renseigne</span>
                      )}
                    </td>
                    <td className="chiffre">
                      {d.departChine || "—"}
                      <div className="detail">
                        {d.arriveeCameroun
                          ? `arrive le ${d.arriveeCameroun}`
                          : d.eta
                            ? `prevu le ${d.eta}`
                            : "pas de date"}
                      </div>
                    </td>
                    <td className="chiffre">{d.chassis.length}</td>
                    <td>
                      {d.commandes.length > 0 ? (
                        <span className="mono">{d.commandes.join(" · ")}</span>
                      ) : d.declarees.length > 0 ? (
                        <>
                          <span className="mono">{d.declarees.join(" · ")}</span>
                          <div className="detail">declare, pas encore affecte</div>
                        </>
                      ) : (
                        <span className="detail">pas encore affecte</span>
                      )}
                      {d.ecarts.length > 0 ? (
                        <div className="detail">
                          ecart : {d.ecarts.join(" · ")} declare ici mais livre
                          ailleurs
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {horsOdoo.length > 0 ? (
        <div className="carte">
          <h2>Connaissements connus de nous seuls</h2>
          <p className="detail">
            Declares ici, sans dossier correspondant dans Odoo. C&apos;est la
            mesure exacte de ce que le tableur savait et qu&apos;Odoo ignorait.
          </p>
          <div className="defilement">
            <table>
              <thead>
                <tr>
                  <th>Connaissement</th>
                  <th>Commandes declarees</th>
                </tr>
              </thead>
              <tbody>
                {horsOdoo.map((h) => (
                  <tr key={h.bl}>
                    <td className="mono">{h.bl}</td>
                    <td>
                      {h.commandes.map((c, i) => (
                        <span key={c}>
                          {i > 0 ? " · " : ""}
                          <Link href={`/suivi/${encodeURIComponent(c)}`} className="mono">
                            {c}
                          </Link>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {!panne ? (
        <FormulaireRattachement bls={dossiers.map((d) => d.bl).filter(Boolean)} />
      ) : null}
    </main>
  );
}
