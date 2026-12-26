import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "E.D.I.T.H. OS — Live Smart-Glasses AR Intelligence",
  description: "Optical Target Lock + Live Cited OSINT powered by You.com APIs",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#040814] text-slate-100 antialiased selection:bg-cyan-400/30 selection:text-cyan-100">
        {children}
      </body>
    </html>
  );
}
