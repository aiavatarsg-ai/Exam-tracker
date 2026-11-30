import type { Metadata, Viewport } from "next";
import AgencyFooter from "@/components/AgencyFooter";
import "./globals.css";

const description =
  "Uncooked is Bylance Technologies’ secure place to track syllabus progress, revise deliberately, finish previous-year papers, and stay on board.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3001"),
  title: {
    default: "Uncooked | From cooked to booked",
    template: "%s | Uncooked",
  },
  description,
  applicationName: "Uncooked",
  creator: "Bylance Technologies",
  publisher: "Bylance Technologies",
  authors: [{ name: "Bylance Technologies", url: "https://x.com/BylanceTech" }],
  category: "education",
  keywords: ["exam prep", "syllabus tracker", "previous year papers", "flashcards", "study planner", "Uncooked", "Bylance Technologies"],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "Uncooked",
    title: "Uncooked | From cooked to booked",
    description,
    url: "/",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: "Uncooked | From cooked to booked",
    description,
    creator: "@BylanceTech",
    images: ["/opengraph-image.png"],
  },
  robots: { index: true, follow: true },
  icons: {
    icon: "/icon.png",
    apple: "/brand/uncooked-icon-dark.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7eedf" },
    { media: "(prefers-color-scheme: dark)", color: "#101613" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700;800&family=DM+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        <div id="main" tabIndex={-1}>
          {children}
        </div>
        <AgencyFooter />
      </body>
    </html>
  );
}
