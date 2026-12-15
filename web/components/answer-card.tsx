"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { BeltLoader } from "@/components/illustrations";
import { useI18n } from "@/lib/i18n";

/** The text of an answer with the line that says where it came from. */
export function AnswerCard({ text, source, model, loading, error, muted }: {
  text?: string;
  source?: string;
  model?: string | null;
  loading: boolean;
  error: string | null;
  muted?: boolean;
}) {
  const { t } = useI18n();
  if (!loading && !error && !text) return null;
  return (
    <Card size="sm" id="result">
      <CardContent className="flex flex-col gap-2">
        {loading ? (
          <div className="flex items-center gap-3 py-1 text-sm text-muted-foreground" role="status">
            <BeltLoader className="w-24 shrink-0" />
            {t("asking")}
          </div>
        ) : error ? (
          <p className="text-sm text-crit" role="alert">{t("failed", { why: error })}</p>
        ) : (
          <>
            <p id="answer" aria-live="polite" className={`whitespace-pre-line text-base leading-relaxed ${muted ? "text-muted-foreground" : ""}`}>
              {text}
            </p>
            <div id="source" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {source && <span>{t("figures_from")} <span className="font-mono">{source}</span></span>}
              <Badge variant="secondary">{model ? t("answer_by_model", { model }) : t("answer_by_sql")}</Badge>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
