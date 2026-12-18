import Link from "next/link";
import { dossierParBL, type DossierBL } from "@/lib/transit";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";

export const dynamic = "force-dynamic";

/** Un conteneur : son parcours, ses vehicules, et les commandes deduites. */
export default async function Connaissement(
  { params }: { params: Promise<{ bl: string }> }
) {
  const { bl: brut } = await params;
  const bl = decodeURIComponent(brut);

  let dossier: DossierBL | null = null;
  let panne: string | null = null;

  try {
    dossier = await dossierParBL(bl);
  } catch (e) {
    if (e instanceof OdooIndisponible) panne = `${e.raison}. Reessaie dans quelques minutes.`;
    else if (e instanceof OdooErreur) panne = e.message;
    else panne = e instanceof Error ? e.message : "Erreur inconnue";
  }

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1 className="mono">{bl}</h1>
        {dossier ? (
          <span className="sous">
            {dossier.id === 0
              ? "declare chez nous, inconnu d'Odoo"
              : (dossier.transporteur || "transporteur inconnu")
                + (dossier.statut ? ` — ${dossier.statut}` : "")}
          </span>
        ) : null}
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/transit">← Transit maritime</Link>
      </p>

      {panne ? (
        <div className="panne">
          <strong>Odoo injoignable</strong>
          <br />
          {panne}
        </div>
      ) : !dossier ? (
        <p className="vide">Aucun dossier de transit sous ce numero.</p>
      ) : dossier.id === 0 ? (
        <>
          <div className="carte">
            <h2>Connu de nous seuls</h2>
            <p>
              Odoo n&apos;a aucun dossier de transit sous ce numero : ni
              transporteur, ni dates, ni chassis rattache. Ce qui suit vient
              de la declaration de rattachement saisie ici.
            </p>
          </div>

          <div className="carte">
            <h2>Commandes declarees</h2>
            <ul className="manquants">
              {dossier.declarees.map((c) => (
                <li key={c}>
                  <Link href={`/suivi/${encodeURIComponent(c)}`} className="mono">
                    {c}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="detail">
              Une intention, pas un fait : aucun chassis n&apos;est encore
              affecte, donc rien ne confirme ce rattachement cote Odoo.
            </p>
          </div>
        </>
      ) : (
        <>
          <div className="carte">
            <h2>Parcours</h2>
            <div className="grille">
              <div>
                <span className="detail">Conteneur</span>
                <br />
                <span className="mono">{dossier.conteneur || "—"}</span>
              </div>
              <div>
                <span className="detail">Depart de Chine</span>
                <br />
                <span className="chiffre">{dossier.departChine || "—"}</span>
              </div>
              <div>
                <span className="detail">Arrivee prevue</span>
                <br />
                <span className="chiffre">{dossier.eta || "—"}</span>
              </div>
              <div>
                <span className="detail">Arrivee reelle</span>
                <br />
                <span className="chiffre">{dossier.arriveeCameroun || "—"}</span>
              </div>
              <div>
                <span className="detail">Sortie du port</span>
                <br />
                <span className="chiffre">{dossier.sortiePort || "—"}</span>
              </div>
              <div>
                <span className="detail">Documents de transit</span>
                <br />
                <span className={dossier.documentsOk ? "pastille" : "pastille alerte"}>
                  {dossier.documentsOk ? "complets" : "incomplets"}
                </span>
              </div>
            </div>
            {dossier.etape !== null ? (
              <p className="detail">
                Correspond a l&apos;etape {dossier.etape} du protocole de suivi client.
              </p>
            ) : null}
            {dossier.shipsgoId ? (
              <p className="detail mono">ShipsGo : {dossier.shipsgoId}</p>
            ) : null}
          </div>

          <div className="carte">
            <h2>Vehicules du conteneur</h2>
            {dossier.chassis.length === 0 ? (
              <p className="vide">Aucun chassis rattache.</p>
            ) : (
              <ul className="manquants">
                {dossier.chassis.map((c) => (
                  <li key={c} className="mono">
                    {c}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="carte">
            <h2>Commandes deduites</h2>
            {dossier.commandes.length === 0 ? (
              <p className="vide">
                Aucune commande ne remonte encore. Les chassis de ce conteneur ne
                sont pas poses sur un bon de livraison — c&apos;est normal tant que
                les vehicules ne sont pas affectes.
              </p>
            ) : (
              <>
                <ul className="manquants">
                  {dossier.commandes.map((c) => (
                    <li key={c}>
                      <Link href={`/suivi/${encodeURIComponent(c)}`} className="mono">
                        {c}
                      </Link>
                    </li>
                  ))}
                </ul>
                {dossier.clients.length > 0 ? (
                  <p className="detail">Clients : {dossier.clients.join(" · ")}</p>
                ) : null}
              </>
            )}
            <p className="detail">
              Rien n&apos;est stocke ici : le lien est recalcule a chaque affichage
              par la chaine chassis → bon de livraison → commande.
            </p>
          </div>

          <div className="carte">
            <h2>Commandes declarees</h2>
            {dossier.declarees.length === 0 ? (
              <p className="vide">
                Aucune declaration.{" "}
                <Link href="/transit">En saisir une</Link>.
              </p>
            ) : (
              <ul className="manquants">
                {dossier.declarees.map((c) => (
                  <li key={c}>
                    <Link href={`/suivi/${encodeURIComponent(c)}`} className="mono">
                      {c}
                    </Link>
                    {dossier.commandes.includes(c) ? (
                      <span className="detail"> — confirme par la deduction</span>
                    ) : dossier.commandes.length > 0 ? (
                      <span className="detail">
                        {" "}
                        — contredit : ce vehicule est livre depuis un autre
                        connaissement
                      </span>
                    ) : (
                      <span className="detail"> — en attente d&apos;affectation</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </main>
  );
}
