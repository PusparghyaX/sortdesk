import type { Metadata } from "next"
import { ThemeProvider } from "next-themes"
import { IBM_Plex_Sans_Thai, Space_Grotesk } from "next/font/google"
import "./globals.css"

import { AppShell } from "@/components/shell/AppShell"
import { AsOfProvider } from "@/lib/as-of"
import { OverviewProvider } from "@/lib/use-overview"
import { I18nProvider } from "@/lib/i18n"
import { layoutScript } from "@/lib/layout-script"

// One family for both scripts, so a mixed line keeps one weight and size; the large figures have their own
const thai = IBM_Plex_Sans_Thai({ subsets: ["thai", "latin"], weight: ["400", "500", "600"], display: "swap", variable: "--font-thai" })
const figure = Space_Grotesk({ subsets: ["latin"], weight: ["400", "500"], display: "swap", variable: "--font-figure" })

export const metadata: Metadata = {
  // link previews need the picture's full address
  metadataBase: new URL("https://sortdesk.onrender.com"),
  title: "Sortdesk · ห้องคุมกะศูนย์คัดแยก",
  description: "รู้ก่อนว่ารถคันไหนจะตกรอบ เพราะอะไร และควรย้ายใครไปช่วย",
  openGraph: {
    title: "sortdesk",
    description: "Know which truck will miss, why, and who to move.",
  },
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="th" suppressHydrationWarning className={`${thai.variable} ${figure.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: layoutScript }} />
      </head>
      <body className="font-sans antialiased selection:bg-accent-100 selection:text-accent-950" suppressHydrationWarning>
        <ThemeProvider defaultTheme="dark" attribute="class">
          <I18nProvider>
            <AsOfProvider>
              <OverviewProvider>
                <AppShell>{children}</AppShell>
              </OverviewProvider>
            </AsOfProvider>
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
