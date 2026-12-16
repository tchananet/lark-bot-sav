import Link from "next/link";
import { notFound } from "next/navigation";
import { chargerClient, type FicheClient } from "@/lib/client";
import { chargerComplements, type Complements } from "@/lib/complements";
import { documentsDuClient, type ResultatDocuments } from "@/lib/documents";
import { OdooIndisponible, OdooErreur } from "@/lib/odoo";

export const dynamic = "force-dynamic";

/**
 * L'onglet administratif : carte grise, entretien, et contentieux.
 *
 * Page separee et non onglet replie, pour une raison de cout : les
 * complements se lisent vehicule par vehicule, et un client comme INNA NDONG
 * HAIDY en a neuf. Charger tout ca sur la fiche principale la rendrait lente
 * pour une information qu'on ne consulte pas a chaque fois.
 *
 * Les contentieux ne sont nulle part dans Odoo. Ils arrivent ici comme des
 * documents de nature « contentieux », depuis la meme source que les contrats.
 */
export default async function Administratif(
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const clientId = Number.parseInt(id, 10);
  if (!Number.isFinite(clientId)) notFound();

  let fiche: FicheClient | null = null;
  const complements: { chassis: string; produit: string; data: Complements }[] = [];
  let documents: ResultatDocuments | null = null;
  let panne: string | null = null;

  try {
    fiche = await chargerClient(clientId);
    if (fiche) {
      // Au plus six vehicules : au-dela, l'ecran devient illisible et la
      // lecture trop longue. Le reste reste accessible par sa fiche dossier.
      for (const v of fiche.vehicules.slice(0, 6)) {
        const data = await chargerComplements(v.pickingId, v.chassis, fiche.id);
        complements.push({ chassis: v.chassis, produit: v.produit, data });
      }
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
          <h1>Administratif</h1>
        </div>
        <div className="panne">
          <strong>Odoo injoignable</strong>
          <br />
          {panne}
        </div>
        <Link href={`/client/${clientId}`}>← Retour a la fiche</Link>
      </main>
    );
  }

  if (!fiche) notFound();

  const contentieux =
    documents?.documents.filter((d) => d.nature === "contentieux") ?? [];

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>{fiche.nom}</h1>
        <span className="sous">Administratif</span>
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href={`/client/${fiche.id}`}>← Fiche client</Link>
      </p>

      <div className="carte">
        <h2>Contentieux</h2>
        {documents && !documents.disponible ? (
          <p className="vide">{documents.raison}</p>
        ) : contentieux.length === 0 ? (
          <p className="vide">Aucun contentieux enregistre pour ce client.</p>
        ) : (
          <ul className="manquants">
            {contentieux.map((d) => (
              <li key={d.cle}>
                {d.lien ? (
                  <a href={d.lien} target="_blank" rel="noreferrer">
                    {d.nom}
                  </a>
                ) : (
                  <strong>{d.nom}</strong>
                )}
                {d.chassis.length > 0 ? (
                  <div className="detail mono">{d.chassis.join(" · ")}</div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {complements.length === 0 ? (
        <div className="carte">
          <h2>Vehicules</h2>
          <p className="vide">Aucun vehicule rattache a ce client.</p>
        </div>
      ) : (
        complements.map((c) => {
          const cg = c.data.carteGrise[0];
          const derniere = c.data.sav.find((i) => !i.nonRemplie);
          const assure =
            c.data.vehicule?.dateFinAssurance &&
            c.data.vehicule.dateFinAssurance !== "—";
          // Les ~80 fiches SAV « Nouveau » sans date ni kilometrage : les
          // compter sans les afficher, pour qu'on sache qu'elles existent.
          const vides = c.data.sav.filter((i) => i.nonRemplie).length;

          return (
            <div className="carte" key={c.chassis || c.produit}>
              <h2 className="mono">{c.chassis || "chassis absent"}</h2>
              <p className="detail">{c.produit}</p>

              <div className="grille">
                <div>
                  <span className="detail">Carte grise</span>
                  <br />
                  {cg ? (
                    <>
                      <span className="pastille ok">{cg.etape}</span>
                      <div className="detail mono">
                        {cg.immatriculation || cg.reference}
                      </div>
                      {cg.valideJusquau && cg.valideJusquau !== "—" ? (
                        <div className="detail">valide jusqu&apos;au {cg.valideJusquau}</div>
                      ) : null}
                    </>
                  ) : (
                    <span className="vide">aucun dossier</span>
                  )}
                </div>

                <div>
                  <span className="detail">Assurance</span>
                  <br />
                  {assure ? (
                    <span className="chiffre">{c.data.vehicule?.dateFinAssurance}</span>
                  ) : (
                    <span className="vide">non renseignee</span>
                  )}
                </div>

                <div>
                  <span className="detail">Entretien</span>
                  <br />
                  {derniere ? (
                    <>
                      <span className="chiffre">{derniere.date}</span>
                      {derniere.kilometrage !== null ? (
                        <div className="detail">
                          {derniere.kilometrage.toLocaleString("fr-FR")} km
                        </div>
                      ) : null}
                      {derniere.prochaineVidange !== null ? (
                        <div className="detail">
                          prochaine vidange a{" "}
                          {derniere.prochaineVidange.toLocaleString("fr-FR")} km
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <span className="vide">aucune intervention</span>
                  )}
                </div>
              </div>

              {vides > 0 ? (
                <p className="detail">
                  {vides} fiche{vides > 1 ? "s" : ""} SAV ouverte
                  {vides > 1 ? "s" : ""} mais vide{vides > 1 ? "s" : ""}.
                </p>
              ) : null}
            </div>
          );
        })
      )}

      {fiche.vehicules.length > complements.length ? (
        <p className="detail">
          {fiche.vehicules.length - complements.length} vehicule(s) non affiche(s)
          ici : ouvrir leur dossier depuis la fiche client.
        </p>
      ) : null}
    </main>
  );
}
