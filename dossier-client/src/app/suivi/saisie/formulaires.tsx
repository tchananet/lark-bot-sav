"use client";

import { useActionState } from "react";
import { posterEtape, posterContact, type Resultat } from "../actions";
import type { Etape } from "@/lib/suivi";

const DEPART: Resultat = { erreur: null };

/**
 * Deux formulaires, volontairement separes.
 *
 * Franchir une etape et contacter un client sont deux gestes differents : on
 * contacte souvent un client sans que rien n'ait avance — le protocole
 * l'impose meme, tous les 15 jours pendant le dedouanement. Les melanger
 * aurait oblige a inventer une etape fictive pour consigner un appel.
 */

export function FormulaireEtape(
  { etapes, commande }: { etapes: Etape[]; commande: string }
) {
  const [etat, action, enCours] = useActionState(posterEtape, DEPART);

  return (
    <form className="carte" action={action}>
      <h2>Franchir une etape</h2>

      {etat.erreur ? (
        <p className="pastille alerte">{etat.erreur}</p>
      ) : null}

      <p>
        <label htmlFor="e-commande">Commande</label>
        <br />
        <input
          id="e-commande"
          name="commande"
          defaultValue={commande}
          placeholder="S00635"
          required
        />
      </p>

      <p>
        <label htmlFor="e-etape">Etape franchie</label>
        <br />
        <select id="e-etape" name="etape" required defaultValue="">
          <option value="" disabled>
            Choisir…
          </option>
          {etapes.map((e) => (
            <option key={e.etape} value={e.etape}>
              {e.etape}. {e.libelle}
              {e.dureeJours !== null ? ` (${e.dureeJours} j)` : " (duree a confirmer)"}
            </option>
          ))}
        </select>
      </p>

      <p>
        <label htmlFor="e-date">Date du franchissement</label>
        <br />
        <input id="e-date" name="date_etape" type="date" />
        <span className="detail"> vide = aujourd&apos;hui</span>
      </p>

      <div className="grille">
        <p>
          <label htmlFor="e-chassis">N° de chassis</label>
          <br />
          <input id="e-chassis" name="chassis" placeholder="a partir de l'etape 2" />
        </p>
        <p>
          <label htmlFor="e-conteneur">N° de conteneur ou de BL</label>
          <br />
          <input id="e-conteneur" name="conteneur" placeholder="a partir de l'etape 5" />
        </p>
      </div>

      <p>
        <label htmlFor="e-note">Note</label>
        <br />
        <input id="e-note" name="note" placeholder="ce qu'il faut retenir" />
      </p>

      <p>
        <label htmlFor="e-par">Saisi par</label>
        <br />
        <input id="e-par" name="saisi_par" placeholder="votre nom" />
      </p>

      <p>
        <button type="submit" disabled={enCours}>
          {enCours ? "Enregistrement…" : "Enregistrer l'etape"}
        </button>
      </p>
    </form>
  );
}

export function FormulaireContact(
  { etapes, commande }: { etapes: Etape[]; commande: string }
) {
  const [etat, action, enCours] = useActionState(posterContact, DEPART);

  return (
    <form className="carte" action={action}>
      <h2>Consigner un contact client</h2>
      <p className="detail">
        Le protocole impose un contact tous les 15 jours pendant le
        dedouanement, meme sans nouveaute.
      </p>

      {etat.erreur ? (
        <p className="pastille alerte">{etat.erreur}</p>
      ) : null}

      <p>
        <label htmlFor="c-commande">Commande</label>
        <br />
        <input
          id="c-commande"
          name="commande"
          defaultValue={commande}
          placeholder="S00635"
          required
        />
      </p>

      <div className="grille">
        <p>
          <label htmlFor="c-etape">Etape au moment du contact</label>
          <br />
          <select id="c-etape" name="etape" defaultValue="">
            <option value="">—</option>
            {etapes.map((e) => (
              <option key={e.etape} value={e.etape}>
                {e.etape}. {e.libelle}
              </option>
            ))}
          </select>
        </p>
        <p>
          <label htmlFor="c-canal">Canal</label>
          <br />
          <select id="c-canal" name="canal" defaultValue="WhatsApp">
            <option>WhatsApp</option>
            <option>Appel</option>
            <option>Visite</option>
            <option>Email</option>
          </select>
        </p>
      </div>

      <p>
        <label htmlFor="c-date">Date du contact</label>
        <br />
        <input id="c-date" name="date_contact" type="date" />
        <span className="detail"> vide = aujourd&apos;hui</span>
      </p>

      <p>
        <label htmlFor="c-resume">Ce qui a ete dit</label>
        <br />
        <input id="c-resume" name="resume" placeholder="resume du message" />
      </p>

      <p>
        <label htmlFor="c-par">Saisi par</label>
        <br />
        <input id="c-par" name="saisi_par" placeholder="votre nom" />
      </p>

      <p>
        <button type="submit" disabled={enCours}>
          {enCours ? "Enregistrement…" : "Consigner le contact"}
        </button>
      </p>
    </form>
  );
}
