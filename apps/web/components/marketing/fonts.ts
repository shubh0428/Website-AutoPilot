import { Instrument_Serif } from "next/font/google";

// Display headlines on the marketing page only (DESIGN.md: never in the dashboard).
export const displaySerif = Instrument_Serif({
  weight: "400",
  subsets: ["latin"],
  display: "swap",
  variable: "--font-instrument-serif",
});
