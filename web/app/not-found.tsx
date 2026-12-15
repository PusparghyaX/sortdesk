"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { LostParcel } from "@/components/illustrations";
import { Logo } from "@/components/logo";
import { useI18n } from "@/lib/i18n";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-16 text-center">
      <Logo className="text-xl font-semibold tracking-tight" />
      <LostParcel className="w-72 max-w-full" />
      <div className="flex flex-col gap-1.5">
        <p className="num font-mono text-xs tracking-widest text-muted-foreground">404</p>
        <h1 className="text-2xl font-semibold">{t("lost_title")}</h1>
        <p className="text-muted-foreground">{t("lost_body")}</p>
      </div>
      <Link href="/" className={buttonVariants({ className: "h-9 px-5" })}>{t("lost_back")}</Link>
    </main>
  );
}
