import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Reply Generator",
  description: "Drafts replies. Never posts.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
