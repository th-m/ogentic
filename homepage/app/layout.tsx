import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ogentic | Application platform",
  description: "Explore how your apps, environments, and infrastructure connect with Ogentic.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark scroll-smooth">
      <body className="bg-background font-inter text-foreground antialiased">{children}</body>
    </html>
  );
}
