import type { Metadata } from "next";
import "../src/index.css";

export const metadata: Metadata = {
  title: "Strata — Enterprise Workflow Canvas",
  icons: { icon: { url: "/favicon.svg", type: "image/svg+xml" } },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="bg-canvas">{children}</body>
    </html>
  );
}
