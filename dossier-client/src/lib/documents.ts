/**
 * Les documents d'un client — contrats, certificats, connaissements, recus —
 * quelle que soit l'endroit ou ils sont ranges.
 *
 * Pourquoi une abstraction. Ces documents ne vivent pas dans Odoo et n'y
 * vivront probablement jamais : ce sont des scans de liasses. Aujourd'hui ils
 * sont sur un disque, demain dans Supabase. L'ecran client ne doit pas avoir a
 * le savoir, et changer de source ne doit pas rouvrir la page.
 *
 * Le rattachement se fait par CHASSIS et non par nom de fichier. C'est la
 * seule cle fiable : la lecture des 65 liasses du 16/12/2026 a montre que
 * `NGO NKOLLO ELISABETH.pdf` contient la facture materielle de NOUBI
 * TCHATCHOUA et le contrat de la CLINIQUE DE LA VISION. Un fichier peut donc
 * concerner plusieurs clients, et son nom ne dit pas qui il concerne.
 *
 * On expose quand meme le nom du fichier tel quel, pour que l'utilisateur voie
 * qu'un document est range ailleurs que sous le nom qu'il cherchait.
 */

export type NatureDocument =
  | "contrat"
  | "bon de commande"
  | "certificat"
  | "connaissement"
  | "facture"
  | "recu"
  | "check-list"
  | "procuration"
  | "contentieux"
  | "autre";

export type Document = {
  /** Identifiant stable dans la source : chemin ou cle d'objet. */
  cle: string;
  /** Nom tel qu'il est range, meme s'il ne correspond pas au client. */
  nom: string;
  nature: NatureDocument;
  /** Chassis reconnus dans le document. Vide = rattachement incertain. */
  chassis: string[];
  /** Nom du client lu DANS le document, pas deduit du nom de fichier. */
  client: string;
  /** Adresse pour l'ouvrir, quand la source sait en fournir une. */
  lien: string | null;
  pages: number | null;
  /** D'ou vient ce document, pour que l'ecran puisse le dire. */
  source: string;
};

/**
 * Une source de documents. Toute implementation doit pouvoir repondre
 * « indisponible » sans lever d'exception : le dossier peut ne pas etre monte,
 * Supabase peut etre injoignable, et l'ecran doit rester utilisable.
 */
export interface SourceDocuments {
  readonly nom: string;
  /** Vrai si la source repond. Ne doit jamais lever. */
  disponible(): Promise<boolean>;
  parChassis(chassis: string[]): Promise<Document[]>;
  parClient(nomClient: string): Promise<Document[]>;
}

/** Ce que l'ecran recoit : les documents, et pourquoi il n'y en a pas. */
export type ResultatDocuments = {
  documents: Document[];
  source: string;
  disponible: boolean;
  /** Message a afficher quand la source ne repond pas. */
  raison: string | null;
};

// ---------------------------------------------------------------------------
// Source « aucune » — le comportement par defaut, et celui d'aujourd'hui.
//
// L'image Docker de la console est construite depuis ./dossier-client seul :
// le dossier docs/ n'y est pas, et aucun volume ne l'y monte. Sans
// configuration, la console ne voit donc AUCUN document, et doit le dire
// plutot que d'afficher une liste vide qui ferait croire qu'il n'y en a pas.
// ---------------------------------------------------------------------------

class SourceAbsente implements SourceDocuments {
  readonly nom = "aucune";
  async disponible(): Promise<boolean> {
    return false;
  }
  async parChassis(): Promise<Document[]> {
    return [];
  }
  async parClient(): Promise<Document[]> {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Source disque — un dossier monte en lecture seule dans le conteneur.
//
// Pour l'activer :
//   DOCUMENTS_SOURCE=disque
//   DOCUMENTS_CHEMIN=/app/docs
// et dans docker-compose.yml, sous dossier-client :
//   volumes:
//     - ./docs:/app/docs:ro
//
// L'index est un fichier JSON produit a l'analyse (un tableau de Document).
// On ne relit pas les PDF a chaque affichage : l'OCR des 65 liasses prend
// une heure, c'est un travail hors ligne.
// ---------------------------------------------------------------------------

class SourceDisque implements SourceDocuments {
  readonly nom = "disque";
  private cache: Document[] | null = null;

  constructor(private readonly chemin: string) {}

  private async charger(): Promise<Document[]> {
    if (this.cache) return this.cache;
    try {
      const { readFile } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const brut = await readFile(join(this.chemin, "index_documents.json"), "utf-8");
      const lu = JSON.parse(brut);
      this.cache = Array.isArray(lu) ? (lu as Document[]) : [];
    } catch {
      this.cache = [];
    }
    return this.cache;
  }

  async disponible(): Promise<boolean> {
    try {
      const { access } = await import("node:fs/promises");
      const { join } = await import("node:path");
      await access(join(this.chemin, "index_documents.json"));
      return true;
    } catch {
      return false;
    }
  }

  async parChassis(chassis: string[]): Promise<Document[]> {
    const cibles = new Set(chassis.map((c) => c.trim().toUpperCase()).filter(Boolean));
    if (cibles.size === 0) return [];
    const tous = await this.charger();
    return tous.filter((d) =>
      d.chassis.some((c) => cibles.has(c.trim().toUpperCase()))
    );
  }

  async parClient(nomClient: string): Promise<Document[]> {
    const cible = nomClient.trim().toLowerCase();
    if (cible.length < 4) return [];
    const tous = await this.charger();
    return tous.filter((d) => d.client.toLowerCase().includes(cible));
  }
}

// ---------------------------------------------------------------------------
// Source Supabase — table d'index + stockage.
//
// Pour l'activer :
//   DOCUMENTS_SOURCE=supabase
//   SUPABASE_URL=https://xxxx.supabase.co
//   SUPABASE_KEY=<cle service ou anon selon la politique RLS>
//   SUPABASE_TABLE_DOCUMENTS=alpha_documents   (par defaut)
//   SUPABASE_BUCKET_DOCUMENTS=alpha-documents  (par defaut)
//
// La table public.alpha_documents porte : cle, nom, nature, chassis
// (tableau), client, pages. Elle a RLS active et AUCUNE politique : seule la
// cle service_role y accede, et elle ne doit jamais quitter le serveur. Ces
// documents contiennent des CNI, des contrats signes et des actes d'huissier.
//
// Le bucket alpha-documents est PUBLIC pour l'instant : le lien construit
// ci-dessous s'ouvre directement. Le jour ou il passera en prive, c'est ici
// qu'il faudra generer une URL signee.
// ---------------------------------------------------------------------------

type LigneSupabase = {
  cle?: string;
  nom?: string;
  nature?: string;
  chassis?: string[] | string | null;
  client?: string;
  pages?: number | null;
};

class SourceSupabase implements SourceDocuments {
  readonly nom = "supabase";

  constructor(
    private readonly url: string,
    private readonly cle: string,
    private readonly table: string,
    private readonly bucket: string
  ) {}

  private async interroger(filtre: string): Promise<Document[]> {
    const adresse =
      `${this.url.replace(/\/+$/, "")}/rest/v1/${this.table}` +
      `?select=cle,nom,nature,chassis,client,pages&${filtre}&limit=100`;
    let reponse: Response;
    try {
      reponse = await fetch(adresse, {
        headers: {
          apikey: this.cle,
          Authorization: `Bearer ${this.cle}`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return [];
    }
    if (!reponse.ok) return [];

    let lignes: LigneSupabase[];
    try {
      lignes = (await reponse.json()) as LigneSupabase[];
    } catch {
      return [];
    }

    return lignes.map((l) => ({
      cle: l.cle ?? "",
      nom: l.nom ?? l.cle ?? "sans nom",
      nature: (l.nature as NatureDocument) ?? "autre",
      chassis: Array.isArray(l.chassis)
        ? l.chassis
        : typeof l.chassis === "string" && l.chassis
          ? [l.chassis]
          : [],
      client: l.client ?? "",
      lien: l.cle
        ? `${this.url.replace(/\/+$/, "")}/storage/v1/object/public/${this.bucket}/${l.cle}`
        : null,
      pages: l.pages ?? null,
      source: this.nom,
    }));
  }

  async disponible(): Promise<boolean> {
    try {
      const reponse = await fetch(
        `${this.url.replace(/\/+$/, "")}/rest/v1/${this.table}?select=cle&limit=1`,
        {
          headers: { apikey: this.cle, Authorization: `Bearer ${this.cle}` },
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        }
      );
      return reponse.ok;
    } catch {
      return false;
    }
  }

  async parChassis(chassis: string[]): Promise<Document[]> {
    const propres = chassis.map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (propres.length === 0) return [];
    // `cs` = contains, l'operateur PostgREST pour « le tableau contient ».
    const resultats = await Promise.all(
      propres.map((c) => this.interroger(`chassis=cs.{${encodeURIComponent(c)}}`))
    );
    const parCle = new Map<string, Document>();
    for (const d of resultats.flat()) parCle.set(d.cle, d);
    return [...parCle.values()];
  }

  async parClient(nomClient: string): Promise<Document[]> {
    const cible = nomClient.trim();
    if (cible.length < 4) return [];
    return this.interroger(`client=ilike.*${encodeURIComponent(cible)}*`);
  }
}

// ---------------------------------------------------------------------------

/** La source active, choisie par l'environnement. */
export function sourceDocuments(): SourceDocuments {
  const choix = (process.env.DOCUMENTS_SOURCE ?? "").toLowerCase();

  if (choix === "supabase") {
    const url = process.env.SUPABASE_URL ?? "";
    const cle = process.env.SUPABASE_KEY ?? "";
    if (url && cle) {
      return new SourceSupabase(
        url,
        cle,
        process.env.SUPABASE_TABLE_DOCUMENTS ?? "alpha_documents",
        process.env.SUPABASE_BUCKET_DOCUMENTS ?? "alpha-documents"
      );
    }
    return new SourceAbsente();
  }

  if (choix === "disque") {
    return new SourceDisque(process.env.DOCUMENTS_CHEMIN ?? "/app/docs");
  }

  return new SourceAbsente();
}

/**
 * Les documents d'un client : par chassis d'abord, par nom en complement.
 *
 * Le resultat dit TOUJOURS d'ou il vient et pourquoi il est vide. Une liste
 * vide sans explication ferait croire que le client n'a aucun document, alors
 * que la source n'est peut-etre simplement pas branchee.
 */
export async function documentsDuClient(
  nomClient: string,
  chassis: string[]
): Promise<ResultatDocuments> {
  const source = sourceDocuments();

  if (!(await source.disponible())) {
    return {
      documents: [],
      source: source.nom,
      disponible: false,
      raison:
        source.nom === "aucune"
          ? "Aucune source de documents n'est configuree. Definir DOCUMENTS_SOURCE."
          : `La source « ${source.nom} » ne repond pas.`,
    };
  }

  const [parChassis, parNom] = await Promise.all([
    source.parChassis(chassis),
    source.parClient(nomClient),
  ]);

  const parCle = new Map<string, Document>();
  for (const d of [...parChassis, ...parNom]) parCle.set(d.cle, d);

  return {
    documents: [...parCle.values()],
    source: source.nom,
    disponible: true,
    raison: null,
  };
}
