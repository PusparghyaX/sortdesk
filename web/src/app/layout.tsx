import type { Metadata } from "next"
import { ThemeProvider } from "next-themes"
import { Inter, Noto_Sans_Thai } from "next/font/google"
import "./globals.css"

import { Sidebar } from "@/components/shell/Sidebar"
import { AsOfProvider } from "@/lib/as-of"
import { I18nProvider } from "@/lib/i18n"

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
      <body
        className="overflow-y-scroll scroll-auto font-sans antialiased selection:bg-indigo-100 selection:text-indigo-700 dark:bg-gray-950"
        suppressHydrationWarning
      >
        <div className="mx-auto max-w-screen-2xl">
          <ThemeProvider defaultTheme="system" attribute="class">
            <I18nProvider>
              <AsOfProvider>
                <Sidebar />
                <main className="lg:pl-72">
                  <div className="p-4 sm:px-6 sm:pb-10 sm:pt-10 lg:px-10 lg:pt-7">{children}</div>
                </main>
              </AsOfProvider>
            </I18nProvider>
          </ThemeProvider>
        </div>
      </body>
    </html>
  )
}
