import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { THEME_BOOT_SCRIPT } from "@/client/theme-script";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { ServiceWorker } from "@/components/ServiceWorker";
import "./globals.css";

// One self-hosted font (§10 Performance): Inter, variable weight, Latin subset.
const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Krikbuzz Live",
  description: "Live cricket scores, ball by ball, with AI commentary.",
  applicationName: "Krikbuzz Live",
  // iPhone "Add to Home Screen" opens it full screen too (§13.11 Extra 2).
  appleWebApp: { capable: true, title: "Krikbuzz", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Light by default whatever the system setting is, so the browser bar matches it.
  themeColor: "#f3f5fb",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // data-theme is set by the boot script before paint, so React must not warn about it.
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        {/* §10 keyboard navigation: the first Tab jumps past the header to the page itself. */}
        <a
          href="#main"
          className="sr-only z-50 rounded-xl font-bold text-ink shadow-pop focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:bg-surface focus:px-4 focus:py-3"
        >
          Skip to content
        </a>
        <ServiceWorker>
          <AuthProvider>{children}</AuthProvider>
        </ServiceWorker>
      </body>
    </html>
  );
}
