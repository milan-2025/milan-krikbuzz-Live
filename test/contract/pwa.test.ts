import { describe, expect, it } from "vitest";
import { baseUrl } from "../support/http";

/** The first request compiles the route in dev mode, which can take a while. */
const PAGE_TIMEOUT_MS = 120_000;

const get = (path: string) => fetch(`${baseUrl()}${path}`);

/** §13.11 Extra 2: installable, with a service worker and an offline page. */
describe("PWA", () => {
  it(
    "serves a manifest that makes the app installable",
    async () => {
      const res = await get("/manifest.webmanifest");
      expect(res.status).toBe(200);
      const manifest = (await res.json()) as {
        name: string;
        display: string;
        start_url: string;
        theme_color: string;
        icons: { src: string; sizes: string; purpose: string }[];
      };
      expect(manifest).toMatchObject({
        name: "Krikbuzz Live",
        display: "standalone",
        start_url: "/",
      });
      expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
      const sizes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
      expect(sizes).toEqual(
        expect.arrayContaining(["192x192:any", "512x512:any", "512x512:maskable"]),
      );
      for (const icon of manifest.icons) {
        const png = await get(icon.src);
        expect(png.status, icon.src).toBe(200);
        expect(png.headers.get("content-type")).toBe("image/png");
      }
    },
    PAGE_TIMEOUT_MS,
  );

  it(
    "links the manifest and the iPhone icon from every page",
    async () => {
      const html = await (await get("/")).text();
      expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
      expect(html).toMatch(/rel="apple-touch-icon" href="\/apple-icon\.png/);
      expect(html).toContain('name="mobile-web-app-capable" content="yes"');
    },
    PAGE_TIMEOUT_MS,
  );

  it(
    "serves the service worker for the whole site",
    async () => {
      const res = await get("/serwist/sw.js");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/javascript/);
      expect(res.headers.get("service-worker-allowed")).toBe("/");
      expect((await res.text()).length).toBeGreaterThan(1000);
    },
    PAGE_TIMEOUT_MS,
  );

  it(
    "has an offline page for pages never opened before",
    async () => {
      const res = await get("/~offline");
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("You&#x27;re offline");
      expect(html).toContain("The scores you opened before are saved on this device.");
    },
    PAGE_TIMEOUT_MS,
  );
});
