import Link from "next/link";
import { notFound } from "next/navigation";
import { controlerDossier, type Dossier } from "@/lib/controles";
import { OdooIndisponible, OdooErreur, formaterFcfa } from "@/lib/odoo";
import { chargerPaiements, totalEncaisse, type Paiement } from "@/lib/paiements";
import { chargerComplements, type Complements } from "@/lib/complements";
import { lienPdf, lienTransfert } from "@/lib/rapport";

export const dynamic = "force-dynamic";


export default async function Fiche({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const pickingId = Number.parseInt(id, 10);
  if (!Number.isFinite(pickingId)) notFound();

  let dossier: Dossier | null = null;
  let paiements: Paiement[] = [];
  let extra: Complements | null = null;
  let panne: string | null = null;

  try {
    dossier = await controlerDossier(pickingId);
    if (dossier) {
      extra = await chargerComplements(pickingId, dossier.chassis, dossier.clientId);
    }
    paiements = await chargerPaiements(dossier?.clientId ?? null, pickingId);
  } catch (e) {
    if (e instanceof OdooIndisponible) panne = e.raison;
    else if (e instanceof OdooErreur) panne = e.message;
    else panne = e instanceof Error ? e.message : "Erreur inconnue";
  }

  if (panne) {
    return (
      <main className="enveloppe">
        <div className="bandeau">
          <h1>Dossier</h1>
        </div>
        <div className="panne">
          <strong>Odoo injoignable</strong>
          <br />
          {panne}
        </div>
        <Link href="/">← Retour</Link>
      </main>
    );
  }

  if (!dossier) notFound();

  const bloquants = dossier.controles.filter((c) => c.bloquant && !c.ok);
  const aVoir = dossier.controles.filter((c) => !c.bloquant && !c.ok);
  const encaisse = totalEncaisse(paiements);

  // Seule la derniere intervention compte pour l'ecran : le detail complet est
  // dans Odoo. Ce qui interesse ici, c'est la prochaine echeance.
  const derniereIntervention = extra?.sav.find((i) => !i.nonRemplie);
  const dossierCg = extra?.carteGrise[0];
  const assure = extra?.vehicule?.dateFinAssurance && extra.vehicule.dateFinAssurance !== "—";

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>{dossier.client || "Client inconnu"}</h1>
        <span className="sous">
          {dossier.vehicule}
          {dossier.chassis ? ` · ${dossier.chassis}` : ""}
          {dossier.livreLe ? ` · livre le ${dossier.livreLe}` : " · pas encore livre"}
        </span>
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/">← Toutes les factures materielles</Link>
      </p>

      <div className="carte">
        <h2>Facture materielle</h2>
        {dossier.pret ? (
          <>
            <div className="action">
              <span className="mono numero-gros">{dossier.numeroFactureMaterielle}</span>
              <a
                className="bouton-pdf gros"
                href={lienPdf(dossier.pickingId)}
                target="_blank"
                rel="noreferrer"
              >
                Telecharger le PDF
              </a>
            </div>
            {aVoir.length > 0 ? (
              <ul className="avertissements">
                {aVoir.map((c) => (
                  <li key={c.cle}>{c.detail}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <>
            <p className="bloque-titre">Pas encore emissible. Il manque :</p>
            <ul className="manquants">
              {bloquants.map((c) => (
                <li key={c.cle}>
                  <strong>{c.libelle}</strong> — {c.detail}
                  {c.quoiFaire ? <div className="detail">{c.quoiFaire}</div> : null}
                </li>
              ))}
            </ul>
            <p className="detail">
              <a href={lienTransfert(dossier.pickingId)} target="_blank" rel="noreferrer">
                Ouvrir {dossier.reference} dans Odoo
              </a>{" "}
              pour corriger.
            </p>
          </>
        )}
      </div>

      <div className="carte">
        <h2>Paiements</h2>
        {paiements.length === 0 ? (
          <p className="vide">Aucun paiement enregistre.</p>
        ) : (
          <>
            <div className="defilement">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Montant</th>
                    <th>Mode</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {paiements.map((p) => (
                    <tr key={p.reference}>
                      <td className="chiffre">{p.date}</td>
                      <td className="chiffre">{formaterFcfa(p.montant)}</td>
                      <td>{p.journal}</td>
                      <td>
                        {p.lettre ? null : (
                          <span className="pastille alerte">non affecte</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  <tr className="total">
                    <td>
                      <strong>Total encaisse</strong>
                    </td>
                    <td className="chiffre">
                      <strong>{formaterFcfa(encaisse)}</strong>
                    </td>
                    <td colSpan={2}>
                      {dossier.montant !== null && encaisse < dossier.montant ? (
                        <span className="detail">
                          sur {formaterFcfa(dossier.montant)}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="detail">Tous les paiements du client, toutes commandes confondues.</p>
          </>
        )}
      </div>

      {assure || dossierCg || derniereIntervention ? (
        <div className="grille">
          {assure ? (
            <div className="carte">
              <h2>Assurance</h2>
              <p>
                Jusqu&apos;au{" "}
                <strong className="chiffre">{extra?.vehicule?.dateFinAssurance}</strong>
              </p>
            </div>
          ) : null}

          {dossierCg ? (
            <div className="carte">
              <h2>Carte grise</h2>
              <p>
                <span className="pastille ok">{dossierCg.etape}</span>
              </p>
              <p className="detail mono">{dossierCg.reference}</p>
            </div>
          ) : null}

          {derniereIntervention ? (
            <div className="carte">
              <h2>Prochaine vidange</h2>
              {derniereIntervention.prochaineVidange !== null ? (
                <p>
                  <strong className="chiffre">
                    {derniereIntervention.prochaineVidange.toLocaleString("fr-FR")} km
                  </strong>
                </p>
              ) : (
                <p className="detail">Non calculee</p>
              )}
              <p className="detail">
                Dernier passage : {derniereIntervention.date}
                {derniereIntervention.kilometrage !== null
                  ? ` a ${derniereIntervention.kilometrage.toLocaleString("fr-FR")} km`
                  : ""}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}
