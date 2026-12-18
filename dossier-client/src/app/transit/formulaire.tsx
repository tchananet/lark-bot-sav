"use client";

import { useActionState } from "react";
import { posterRattachement, type Resultat } from "./actions";

const DEPART: Resultat = { erreur: null };

/**
 * Declarer un rattachement commande → connaissement.
 *
 * Le connaissement est un champ libre et non une liste : on reserve parfois un
 * conteneur avant que son dossier n'existe dans Odoo, et refuser la saisie
 * dans ce cas reviendrait a renvoyer l'agent vers son tableur.
 */
export function FormulaireRattachement({ bls }: { bls: string[] }) {
  const [etat, action, enCours] = useActionState(posterRattachement, DEPART);

  return (
    <form className="carte" action={action}>
      <h2>Rattacher une commande a un connaissement</h2>
      <p className="detail">
        A remplir a la reservation du conteneur, avant que les chassis ne soient
        affectes. Des qu&apos;Odoo peut deduire le lien, c&apos;est la deduction
        qui fait foi et cette declaration passe au second plan.
      </p>

      {etat.erreur ? <p className="pastille alerte">{etat.erreur}</p> : null}
      {etat.succes ? <p className="pastille">{etat.succes}</p> : null}

      <div className="grille">
        <p>
          <label htmlFor="r-bl">Connaissement</label>
          <br />
          <input
            id="r-bl"
            name="bl"
            list="bl-connus"
            placeholder="MEDUK7757678"
            required
          />
          <datalist id="bl-connus">
            {bls.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </p>
        <p>
          <label htmlFor="r-commande">Commande</label>
          <br />
          <input id="r-commande" name="commande" placeholder="S00635" required />
        </p>
      </div>

      <p>
        <label htmlFor="r-note">Note</label>
        <br />
        <input id="r-note" name="note" placeholder="ce qu'il faut retenir" />
      </p>

      <p>
        <label htmlFor="r-par">Saisi par</label>
        <br />
        <input id="r-par" name="saisi_par" placeholder="votre nom" />
      </p>

      <p>
        <button type="submit" disabled={enCours}>
          {enCours ? "Enregistrement…" : "Declarer le rattachement"}
        </button>
      </p>
    </form>
  );
}
