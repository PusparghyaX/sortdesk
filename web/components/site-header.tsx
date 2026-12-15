"use client";

import { MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Logo } from "@/components/logo";
import { useI18n, type Lang } from "@/lib/i18n";

export function SiteHeader({ status, error }: { status: string; error: boolean }) {
  const { t, lang, setLang } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <h1 className="text-lg font-semibold tracking-tight">
          <Logo />
        </h1>
        <Badge variant="outline" className="border-warn text-warn">{t("simulated")}</Badge>
        <span className={`text-xs ${error ? "text-crit" : "text-muted-foreground"}`} role="status">{status}</span>
        <div className="ml-auto flex items-center gap-2">
          <ToggleGroup
            aria-label={t("lang")}
            variant="outline"
            size="sm"
            value={[lang]}
            onValueChange={(v) => v[0] && setLang(v[0] as Lang)}
          >
            <ToggleGroupItem value="th">ไทย</ToggleGroupItem>
            <ToggleGroupItem value="en">EN</ToggleGroupItem>
          </ToggleGroup>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("theme")}
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
          >
            <SunIcon className="hidden dark:block" />
            <MoonIcon className="dark:hidden" />
          </Button>
        </div>
      </div>
    </header>
  );
}
