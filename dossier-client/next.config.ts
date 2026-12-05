import type { NextConfig } from "next";

const config: NextConfig = {
  // Image autonome pour Docker / Portainer : pas besoin de node_modules au runtime.
  output: "standalone",
  reactStrictMode: true,
  // La console ne doit jamais etre indexee, meme si le sous-domaine fuite.
  async headers() {
    return [
      {
        source: "/:chemin*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default config;
