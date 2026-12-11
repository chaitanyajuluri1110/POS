import type { Metadata } from "next";
import Script from "next/script";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Saree Shop POS",
  description: "Saree Shop point of sale, inventory, and credit management.",
  manifest: "/manifest.json",
  applicationName: "Saree Shop POS",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Saree POS",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        {process.env.NODE_ENV === "production" && (
          <Script id="register-saree-pos-service-worker" strategy="afterInteractive">
            {`if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
    console.error("Could not register the POS service worker.", error);
  });
}`}
          </Script>
        )}
      </body>
    </html>
  );
}
