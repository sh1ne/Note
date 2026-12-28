import type { Metadata, Viewport } from "next";
import "./globals.css";
import Providers from "./providers";


export const metadata: Metadata = {
  title: "Noter",
  metadataBase: new URL("https://noter.ryankrajniak.com"),
  alternates: { canonical: "/" },
  robots: { index: false, follow: false, nocache: true },
  appleWebApp: { capable: true, title: "Noter", statusBarStyle: "black" },
  description: "Private notes and checklists across your devices.",
  manifest: "/manifest.json",
  icons: {
    icon: "/favicon.svg",
    apple: "/icon-180.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  viewportFit: 'cover',
  initialScale: 1,
  themeColor: "#000000",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased" suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
