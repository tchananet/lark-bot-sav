import Link from "next/link";
import {
  etatDesCommandes, SuiviIndisponible, type EtatCommande,
} from "@/lib/suivi";

export const dynamic = "force-dynamic";

/**
 * Le tableau de bord du suivi : ce qui demande une action en haut.
 *
 * L'ordre n'est pas chronologique mais par urgence — silence pendant le
 * dedouanement d'abord, puis retard, puis anciennete. Un ecran qui se
 * contente d'afficher l'etape courante ne sert a rien : c'est le silence qui
 * a produit les mises en demeure de CHRONO SERVICE et de SCI SINAHA, pas le
 * retard lui-meme.
 */
export default async function Suivi() {
  let commandes: EtatCommande[] = [];
  let panne: string | null = null;

  try {
    commandes = await etatDesCommandes();
  } catch (e) {
    panne = e instanceof SuiviIndisponible ? e.raison
      : e instanceof Error ? e.message : "Erreur inconnue";
  }

  const aTraiter = commandes.filter((c) => c.silenceDedouanement || c.enRetard);

  return (
    <main className="enveloppe">
      <div className="bandeau">
        <h1>Suivi des commandes</h1>
        {commandes.length > 0 ? (
          <span className="sous">
            {aTraiter.length} a traiter sur {commandes.length}
          </span>
        ) : null}
      </div>

      <p style={{ marginBottom: "1.2rem" }}>
        <Link href="/">← Factures materielles</Link>
        {" · "}
        <Link href="/clients">Clients</Link>
        {" · "}
        <Link href="/transit">Transit maritime →</Link>{" · "}<Link href="/suivi/saisie">Saisir une etape →</Link>
      </p>

      {panne ? (
        <div className="panne">
          <strong>Suivi injoignable</strong>
          <br />
          {panne}
        </div>
      ) : commandes.length === 0 ? (
        <p className="vide">
          Aucune commande suivie. Commencez par en saisir une.
        </p>
      ) : (
        <div className="carte">
          <div className="defilement">
            <table>
              <thead>
                <tr>
                  <th>Commande</th>
                  <th>Etape</th>
                  <th>Depuis</th>
                  <th>Dernier contact</th>
                  <th>Chassis</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {commandes.map((c) => (
                  <tr key={c.commande}>
                    <td>
                      <Link href={`/suivi/${encodeURIComponent(c.commande)}`}>
                        <strong className="mono">{c.commande}</strong>
                      </Link>
                    </td>
                    <td>
                      {c.etape}. {c.etapeLibelle}
                    </td>
                    <td className="chiffre">
                      {c.joursDansEtape} j
                      {c.dureeIndicative !== null ? (
                        <span className="detail"> / {c.dureeIndicative} j</span>
                      ) : (
                        <span className="detail"> / a confirmer</span>
                      )}
                    </td>
                    <td className="chiffre">
                      {c.joursDepuisContact === null ? (
                        <span className="vide">jamais</span>
                      ) : (
                        `il y a ${c.joursDepuisContact} j`
                      )}
                    </td>
                    <td className="mono">{c.chassis || "—"}</td>
                    <td>
                      {c.silenceDedouanement ? (
                        <div>
                          <span className="pastille alerte">a rappeler</span>
                        </div>
                      ) : null}
                      {c.enRetard ? (
                        <div>
                          <span className="pastille alerte">depasse</span>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="detail">
            « A rappeler » : plus de 15 jours sans contact pendant le
            dedouanement, comme l&apos;exige le protocole. « Depasse » :
            l&apos;etape dure plus longtemps que sa duree indicative. La
            fabrication et le transit maritime n&apos;ont pas de duree au
            protocole, ils ne declenchent donc jamais d&apos;alerte de retard.
          </p>
        </div>
      )}
    </main>
  );
}
