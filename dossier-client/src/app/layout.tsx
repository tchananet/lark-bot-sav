import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dossier client — Alpha Motors",
  description: "Console interne : dossiers clients, factures materielles, SAV.",
  robots: { index: false, follow: false },
};

export default function Racine({ children }: { children: React.ReactNode }) {
  const demo = process.env.DEMO === "1";
  return (
    <html lang="fr">
      <body>
        {demo ? (
          <div className="ruban-demo">
            Mode démonstration — données figées du 24/11/2026, aucune connexion à
            Odoo. Retire <code>DEMO=1</code> du <code>.env</code> pour passer en réel.
          </div>
        ) : null}
        {children}
      </body>
    </html>
  );
}
