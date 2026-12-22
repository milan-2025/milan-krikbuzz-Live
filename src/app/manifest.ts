import type { MetadataRoute } from "next";

/** §13.11 Extra 2: installable, opens like an app. Colours match the light theme (decision 5). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Krikbuzz Live",
    short_name: "Krikbuzz",
    description: "Live cricket scores, ball by ball, with AI commentary.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f3f5fb",
    theme_color: "#f3f5fb",
    categories: ["sports"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
