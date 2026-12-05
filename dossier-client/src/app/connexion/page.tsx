export default async function Connexion({
  searchParams,
}: {
  searchParams: Promise<{ suite?: string; erreur?: string }>;
}) {
  const { suite, erreur } = await searchParams;

  return (
    <main className="enveloppe" style={{ maxWidth: 420, paddingTop: "5rem" }}>
      <div className="bandeau">
        <h1>Dossier client</h1>
        <span className="sous">Alpha Motors — console interne</span>
      </div>

      {erreur ? <div className="panne">Mot de passe incorrect.</div> : null}

      <form action="/api/connexion" method="post" className="carte">
        <h2>Acces</h2>
        <input type="hidden" name="suite" value={suite ?? "/"} />
        <div className="recherche">
          <input
            type="password"
            name="motdepasse"
            placeholder="Mot de passe partage"
            autoFocus
            required
            autoComplete="current-password"
          />
          <button type="submit">Entrer</button>
        </div>
        <p className="detail">
          Mot de passe unique pour toute l&apos;equipe. Cette console est en lecture
          seule : elle ne modifie rien dans Odoo.
        </p>
      </form>
    </main>
  );
}
