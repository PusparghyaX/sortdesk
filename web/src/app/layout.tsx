import type { Metadata } from "next"
import { ThemeProvider } from "next-themes"
// One family for both scripts, so a mixed line keeps one weight and size; the large figures have their own.
// The files come with npm, so a build does not depend on Google Fonts answering.
import "@fontsource/ibm-plex-sans-thai/400.css"
import "@fontsource/ibm-plex-sans-thai/500.css"
import "@fontsource/ibm-plex-sans-thai/600.css"
import "@fontsource/space-grotesk/400.css"
import "@fontsource/space-grotesk/500.css"
import "./globals.css"

import { AppShell } from "@/components/shell/AppShell"
import { PageTitle } from "@/components/shell/PageTitle"
import { AsOfProvider } from "@/lib/as-of"
import { OverviewProvider } from "@/lib/use-overview"
import { I18nProvider } from "@/lib/i18n"
import { MeProvider } from "@/lib/me"
import { layoutScript } from "@/lib/layout-script"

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
    <html lang="th" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: layoutScript }} />
      </head>
      <body className="font-sans antialiased selection:bg-accent-100 selection:text-accent-950" suppressHydrationWarning>
        <ThemeProvider defaultTheme="dark" attribute="class">
          <I18nProvider>
            <PageTitle />
            <MeProvider>
              <AsOfProvider>
                <OverviewProvider>
                  <AppShell>{children}</AppShell>
                </OverviewProvider>
              </AsOfProvider>
            </MeProvider>
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
