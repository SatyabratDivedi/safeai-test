import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Service usage · ServiceLens",
  description: "Monitor traffic, reliability, and spend across your services.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
