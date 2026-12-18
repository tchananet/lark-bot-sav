import Link from "next/link";
import {
  etatCommande, historique, contacts, SuiviIndisponible,
  type EtatCommande, type PassageEtape, type Contact,
} from "@/lib/suivi";
import { transitDeLaCommande, type DossierBL } from "@/lib/transit";

export const dynamic = "force-dynamic";

const jour = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("fr-FR");
};

/** Le parcours d'une commande : son etat, son historique, ses contacts. */
export default async function Commande(
  { params }: { params: Promise<{ commande: string }> }
) {
  const { commande: brut } = await params;
  const commande = decodeURIComponent(brut);

  let etat: EtatCommande | null = null;
  let passages: PassageEtape[] = [];
  let echanges: Contact[] = [];
  let panne: string | null = null;

  /**
   * Le transit vient d'Odoo, pas de notre base. On l'isole dans son propre
   * essai : une panne du tunnel Cloudflare ne doit pas emporter le suivi, qui
   * lui tient debout tout seul.
   */
  let transit: DossierBL | null = null;

  try {
    etat = await etatCommande(commande);
    passages = await historique(commande);
    echanges = await contacts(commande);
  } catch (e) {
    panne = e instanceof SuiviIndisponible ? e.raison
      : e instanceof Error ? e.message : "Erreur inconnue";
  }

  try {
    transit = await transitDeLaCommande(commande);
  } catch {
    transit = null;
  }

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1 className="mono">{commande}</h1>
        {etat ? (
          <span className="sous">
            Etape {etat.etape} — {etat.etapeLibelle}
          </span>
        ) : null}
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/suivi">← Tableau de suivi</Link>
        {" · "}
        <Link href={`/suivi/saisie?commande=${encodeURIComponent(commande)}`}>
          Saisir →
        </Link>
      </p>

      {transit ? (
        <div className="carte">
          <h2>Transit maritime</h2>
          <p className="detail">
            {transit.origine === "deduction"
              ? "Deduit d'Odoo par la chaine chassis → bon de livraison → connaissement : c'est un fait."
              : "Declare a la reservation du conteneur, pas encore confirme par l'affectation d'un chassis : c'est une intention."}
          </p>
          <div className="grille">
            <div>
              <span className="detail">Connaissement</span>
              <br />
              <Link
                href={`/transit/${encodeURIComponent(transit.bl)}`}
                className="mono"
              >
                {transit.bl}
              </Link>
            </div>
            {transit.id !== 0 ? (
              <>
                <div>
                  <span className="detail">Transporteur</span>
                  <br />
                  {transit.transporteur || "—"}
                </div>
                <div>
                  <span className="detail">Statut</span>
                  <br />
                  {transit.statut || "—"}
                  {transit.etape !== null ? (
                    <div className="detail">etape {transit.etape}</div>
                  ) : null}
                </div>
                <div>
                  <span className="detail">Arrivee</span>
                  <br />
                  <span className="chiffre">
                    {transit.arriveeCameroun || transit.eta || "—"}
                  </span>
                  <div className="detail">
                    {transit.arriveeCameroun ? "reelle" : transit.eta ? "prevue" : ""}
                  </div>
                </div>
              </>
            ) : null}
          </div>
          {transit.id === 0 ? (
            <p className="detail">
              Odoo n&apos;a pas de dossier pour ce connaissement : ni
              transporteur, ni dates, ni chassis rattache. Seul le
              rattachement a la commande est connu.
            </p>
          ) : null}
          {etat && transit.etape !== null && transit.etape !== etat.etape ? (
            <p className="pastille alerte">
              Odoo place ce conteneur a l&apos;etape {transit.etape}, la saisie
              dit {etat?.etape}. Odoo fait foi : il suit le vehicule, pas la
              declaration.
            </p>
          ) : null}
        </div>
      ) : null}

      {panne ? (
        <div className="panne">
          <strong>Suivi injoignable</strong>
          <br />
          {panne}
        </div>
      ) : !etat ? (
        <p className="vide">
          Aucune etape n&apos;a encore ete saisie pour cette commande. Ce que
          la carte ci-dessus affiche vient d&apos;Odoo ou de la declaration de
          rattachement, pas de la saisie.{" "}
          <Link href={`/suivi/saisie?commande=${encodeURIComponent(commande)}`}>
            Enregistrer sa premiere etape
          </Link>
          .
        </p>
      ) : (
        <>
          {etat.silenceDedouanement || etat.enRetard ? (
            <div className="panne">
              {etat.silenceDedouanement ? (
                <p>
                  <strong>A rappeler.</strong> Dedouanement depuis{" "}
                  {etat.joursDansEtape} jours,{" "}
                  {etat.joursDepuisContact === null
                    ? "aucun contact consigne"
                    : `dernier contact il y a ${etat.joursDepuisContact} jours`}
                  . Le protocole impose un point tous les 15 jours, meme sans
                  nouveaute.
                </p>
              ) : null}
              {etat.enRetard ? (
                <p>
                  <strong>Etape depassee.</strong> {etat.joursDansEtape} jours
                  pour une duree indicative de {etat.dureeIndicative} jours.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="carte">
            <h2>Etat</h2>
            <div className="grille">
              <div>
                <span className="detail">Depuis</span>
                <br />
                <strong className="chiffre">{etat.joursDansEtape} jours</strong>
                <div className="detail">
                  {etat.dureeIndicative !== null
                    ? `duree indicative ${etat.dureeIndicative} j`
                    : "duree a confirmer"}
                </div>
              </div>
              <div>
                <span className="detail">Chassis</span>
                <br />
                <span className="mono">{etat.chassis || "—"}</span>
              </div>
              <div>
                <span className="detail">Conteneur / BL</span>
                <br />
                <span className="mono">{etat.conteneur || "—"}</span>
              </div>
            </div>
            {etat.note ? <p className="detail">{etat.note}</p> : null}
          </div>

          <div className="carte">
            <h2>Parcours</h2>
            {passages.length === 0 ? (
              <p className="vide">Aucune etape enregistree.</p>
            ) : (
              <ul className="manquants">
                {passages.map((p) => (
                  <li key={p.id}>
                    <strong>
                      {p.etape}. {p.libelle}
                    </strong>{" "}
                    — {jour(p.dateEtape)}
                    {p.note ? <div className="detail">{p.note}</div> : null}
                    {p.saisiPar ? (
                      <div className="detail">saisi par {p.saisiPar}</div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="carte">
            <h2>Contacts client</h2>
            {echanges.length === 0 ? (
              <p className="vide">
                Aucun contact consigne. Le protocole demande de consigner
                chaque message, sa date et l&apos;etape.
              </p>
            ) : (
              <div className="defilement">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Canal</th>
                      <th>Etape</th>
                      <th>Resume</th>
                      <th>Par</th>
                    </tr>
                  </thead>
                  <tbody>
                    {echanges.map((c) => (
                      <tr key={c.id}>
                        <td className="chiffre">{jour(c.dateContact)}</td>
                        <td>{c.canal || "—"}</td>
                        <td>{c.etape ?? "—"}</td>
                        <td>{c.resume || "—"}</td>
                        <td>{c.saisiPar || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </main>
  );
}
