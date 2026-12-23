import type { Metadata } from "next"
import { SettingsPage } from "@/components/account/SettingsPage"

export const metadata: Metadata = { title: "ตั้งค่า · Sortdesk" }

export default function Page() {
  return <SettingsPage />
}
