import Link from "next/link";
import { notFound } from "next/navigation";
import { chargerClient, type FicheClient } from "@/lib/client";
import { chargerPaiements, totalEncaisse, type Paiement } from "@/lib/paiements";
import { documentsDuClient, type ResultatDocuments } from "@/lib/documents";
import { OdooIndisponible, OdooErreur, formaterFcfa } from "@/lib/odoo";

export const dynamic = "force-dynamic";

export default async function Client({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const clientId = Number.parseInt(id, 10);
  if (!Number.isFinite(clientId)) notFound();

  let fiche: FicheClient | null = null;
  let paiements: Paiement[] = [];
  let documents: ResultatDocuments | null = null;
  let panne: string | null = null;

  try {
    fiche = await chargerClient(clientId);
    if (fiche) {
      paiements = await chargerPaiements(clientId);
      documents = await documentsDuClient(
        fiche.nom,
        fiche.vehicules.map((v) => v.chassis).filter(Boolean)
      );
    }
  } catch (e) {
    if (e instanceof OdooIndisponible) panne = e.raison;
    else if (e instanceof OdooErreur) panne = e.message;
    else panne = e instanceof Error ? e.message : "Erreur inconnue";
  }

  if (panne) {
    return (
      <main className="enveloppe">
        <div className="bandeau">
          <h1>Client</h1>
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

  if (!fiche) notFound();

  const identite = [
    fiche.telephone,
    fiche.mobile && fiche.mobile !== fiche.telephone ? fiche.mobile : "",
    fiche.email,
  ].filter(Boolean);

  const lieu = [fiche.adresse, fiche.ville].filter(Boolean).join(", ");
  const nonLettres = paiements.filter((p) => !p.lettre);

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>{fiche.nom || "Client sans nom"}</h1>
        <span className="sous">
          {fiche.societe ? `${fiche.societe} · ` : ""}
          {fiche.nbAchats} achat{fiche.nbAchats > 1 ? "s" : ""}
        </span>
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/">← Toutes les factures materielles</Link>
        {" · "}
        <Link href={`/client/${fiche.id}/administratif`}>Administratif →</Link>
      </p>

      {/* Le doublon en tete : ouvrir la mauvaise fiche montre zero achat et
          fait croire que le client est nouveau. C'est exactement ce qui s'est
          produit avec la fiche « 655537303 ». */}
      {fiche.doublons.length > 0 ? (
        <div className="panne">
          <strong>
            {fiche.doublons.length === 1
              ? "Cette fiche a un doublon"
              : `Cette fiche a ${fiche.doublons.length} doublons`}
          </strong>
          <ul className="manquants">
            {fiche.doublons.map((d) => (
              <li key={d.id}>
                <Link href={`/client/${d.id}`}>{d.nom}</Link> — {d.raison},{" "}
                {d.nbAchats} achat{d.nbAchats > 1 ? "s" : ""}
              </li>
            ))}
          </ul>
          <p className="detail">
            A fusionner dans Odoo : la console ne peut pas ecrire sur les fiches
            client.
          </p>
        </div>
      ) : null}

      <div className="carte">
        <h2>Identite</h2>
        <p>{identite.length > 0 ? identite.join(" · ") : <span className="vide">Aucune coordonnee</span>}</p>
        {lieu ? <p className="detail">{lieu}</p> : null}
        <p className="detail">
          NUI : <span className="mono">{fiche.nui || "—"}</span>
          {" · "}
          {fiche.typePiece || "Piece"} :{" "}
          <span className="mono">{fiche.piece || "—"}</span>
        </p>
      </div>

      <div className="carte">
        <h2>Argent</h2>
        <div className="grille">
          <div>
            <span className="detail">Facture</span>
            <br />
            <strong className="chiffre">{formaterFcfa(fiche.facture)}</strong>
          </div>
          <div>
            <span className="detail">Encaisse</span>
            <br />
            <strong className="chiffre">{formaterFcfa(fiche.encaisse)}</strong>
          </div>
          <div>
            <span className="detail">Reste</span>
            <br />
            <strong className="chiffre">
              {fiche.reste > 0 ? (
                <span className="pastille alerte">{formaterFcfa(fiche.reste)}</span>
              ) : (
                formaterFcfa(0)
              )}
            </strong>
          </div>
        </div>
      </div>

      <div className="carte">
        <h2>
          {fiche.vehicules.length} vehicule{fiche.vehicules.length > 1 ? "s" : ""}
        </h2>
        {fiche.vehicules.length === 0 ? (
          <p className="vide">Aucune livraison de vehicule rattachee a ce client.</p>
        ) : (
          fiche.vehicules.map((v) => (
            <div key={v.pickingId} className="carte">
              <p>
                <strong className="mono">{v.chassis || "chassis absent"}</strong>
                {" — "}
                {v.produit}
              </p>
              <p className="detail">
                {v.commande || "sans commande"}
                {v.montant !== null ? ` · ${formaterFcfa(v.montant)}` : ""}
                {" · "}
                {v.livreLe ? `livre le ${v.livreLe}` : v.etat}
              </p>
              <p className="detail">
                {v.numeroFactureMaterielle ? (
                  <span className="mono">{v.numeroFactureMaterielle}</span>
                ) : (
                  <span className="pastille alerte">facture materielle absente</span>
                )}
                {" · "}
                <Link href={`/dossier/${v.pickingId}`}>{v.reference}</Link>
              </p>
            </div>
          ))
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
                      <strong>Total lettre</strong>
                    </td>
                    <td className="chiffre">
                      <strong>{formaterFcfa(totalEncaisse(paiements))}</strong>
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tbody>
              </table>
            </div>
            {nonLettres.length > 0 ? (
              <p className="detail">
                {nonLettres.length} versement{nonLettres.length > 1 ? "s" : ""} encaisse
                {nonLettres.length > 1 ? "s" : ""} mais non affecte
                {nonLettres.length > 1 ? "s" : ""} a une facture.
              </p>
            ) : null}
          </>
        )}
      </div>

      <div className="carte">
        <h2>Documents</h2>
        {documents && !documents.disponible ? (
          <>
            <p className="vide">{documents.raison}</p>
            <p className="detail">
              Tant qu&apos;aucune source n&apos;est branchee, cet ecran ne peut pas dire
              si ce client a un contrat.
            </p>
          </>
        ) : documents && documents.documents.length === 0 ? (
          <p className="vide">
            Aucun document trouve pour ce client ni pour ses chassis — source
            « {documents.source} ».
          </p>
        ) : (
          <ul className="manquants">
            {documents?.documents.map((d) => (
              <li key={d.cle}>
                <strong>{d.nature}</strong>
                {" — "}
                {d.lien ? (
                  <a href={d.lien} target="_blank" rel="noreferrer">
                    {d.nom}
                  </a>
                ) : (
                  d.nom
                )}
                {d.client && d.client.toLowerCase() !== fiche.nom.toLowerCase() ? (
                  <div className="detail">
                    Range sous un autre nom. Client lu dans le document : {d.client}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
