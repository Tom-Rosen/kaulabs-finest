import type { Metadata, Viewport } from "next";
import { Fraunces, Instrument_Sans, Jersey_10 } from "next/font/google";
import { IdentityGate } from "@/components/identity";
import { LEAGUE_NAME } from "@/lib/config";
import { Shell } from "@/components/shell";
import "./globals.css";

const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], axes: ["SOFT", "opsz"] });
const instrument = Instrument_Sans({ variable: "--font-instrument", subsets: ["latin"] });
const jersey = Jersey_10({ variable: "--font-jersey", subsets: ["latin"], weight: "400" }); // the pixel lettering on the login

export const metadata: Metadata = {
  title: LEAGUE_NAME,
  description: `Standings, rosters, trades and records for the ${LEAGUE_NAME} fantasy football league.`,
};

export const viewport: Viewport = { themeColor: "#121212" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${fraunces.variable} ${instrument.variable} ${jersey.variable} antialiased`}>
      <body className="min-h-dvh font-sans">
        <IdentityGate>
          <Shell>{children}</Shell>
        </IdentityGate>
      </body>
    </html>
  );
}
