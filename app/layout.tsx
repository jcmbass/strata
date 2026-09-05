import type { Metadata } from "next";
import "../src/index.css";

export const metadata: Metadata = {
  title: "Strata — Enterprise Workflow Canvas",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}