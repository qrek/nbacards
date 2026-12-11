import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rip Night",
  description: "Valeur en direct des cartes NBA qu'on ouvre ce soir",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Rip Night", statusBarStyle: "black-translucent" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: "cover", themeColor: "#000000" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={`dark ${GeistSans.variable}`}>
      <body className="bg-black text-white antialiased">{children}</body>
    </html>
  );
}
