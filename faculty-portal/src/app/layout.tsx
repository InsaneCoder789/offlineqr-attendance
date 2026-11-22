import "./globals.css";
import "@fontsource-variable/manrope";
import { GeistSans } from "geist/font/sans";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { ProductCacheMigration } from "@/components/ProductCacheMigration";

export { siteMetadata as metadata } from "../lib/public-site";

/** The product renders in light Pearl Silk only, so there is no theme provider or dark class. */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={GeistSans.variable} style={{ colorScheme: "light" }}>
      <body>
        <ProductCacheMigration />
        <TooltipProvider>
          {children}
          <Toaster position="top-right" richColors />
        </TooltipProvider>
      </body>
    </html>
  );
}
