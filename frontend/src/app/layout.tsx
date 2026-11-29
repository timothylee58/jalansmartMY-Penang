import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "JalanSmart MY — Penang Flood-to-Transit Command Center",
  description:
    "Real-time Rapid Penang GTFS-RT transit fusion with JPS flash-flood telemetry and autonomous OSRM detour & bilingual dispatch agent.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased min-h-screen bg-[#090d16] text-slate-100">
        {children}
      </body>
    </html>
  );
}
