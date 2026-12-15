import type { Metadata } from "next"
import { ThemeProvider } from "next-themes"
import { Inter, Noto_Sans_Thai } from "next/font/google"
import "./globals.css"

import { AppShell } from "@/components/shell/AppShell"
import { AsOfProvider } from "@/lib/as-of"
import { I18nProvider } from "@/lib/i18n"
import { layoutScript } from "@/lib/layout-script"

const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" })
// Inter has no Thai letters; this takes over for them so a mixed line keeps one weight and size
const thai = Noto_Sans_Thai({ subsets: ["thai"], display: "swap", variable: "--font-thai" })

export const metadata: Metadata = {
  title: "sortdesk",
  description: "Sort center shift desk, simulated data",
  openGraph: {
    title: "sortdesk",
    description: "Know which truck will miss, why, and who to move. All data is simulated.",
  },
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="th" suppressHydrationWarning className={`${inter.variable} ${thai.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: layoutScript }} />
      </head>
      <body className="font-sans antialiased selection:bg-accent-100 selection:text-accent-900" suppressHydrationWarning>
        <ThemeProvider defaultTheme="system" attribute="class">
          <I18nProvider>
            <AsOfProvider>
              <AppShell>{children}</AppShell>
            </AsOfProvider>
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
