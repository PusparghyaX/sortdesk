"use client"

// The frame itself failed, so this takes the place of the whole document.
import { useEffect } from "react"
import "@fontsource/ibm-plex-sans-thai/400.css"
import "@fontsource/ibm-plex-sans-thai/500.css"
import "./globals.css"
import { Broken } from "@/components/Broken"
import { load } from "@/lib/storage"

export default function GlobalError() {
  useEffect(() => {
    // next-themes keeps the choice here; the desk is dark unless somebody chose otherwise
    const theme = load("theme")
    const light = theme === "light" || (theme === "system" && !matchMedia("(prefers-color-scheme: dark)").matches)
    document.documentElement.classList.toggle("dark", !light)
  }, [])
  return (
    <html lang="th" className="dark">
      <body className="h-dvh font-sans antialiased">
        <Broken />
      </body>
    </html>
  )
}
