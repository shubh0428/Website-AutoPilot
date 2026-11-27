import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { ToastProvider } from "@/components/toast";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Autopilot Core", template: "%s | Autopilot Core" },
  description:
    "Paste a URL. A team of 22 agents finds and fixes what stops Google and AI assistants from reading your site.",
};

// Never disable zoom (DESIGN.md).
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0B0B0D" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-dvh bg-bg text-fg">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
