import type { Metadata } from "next"
import { HandoverPage } from "@/components/handover/HandoverPage"

export const metadata: Metadata = { title: "ส่งกะ · Sortdesk" }

export default function Page() {
  return <HandoverPage />
}
