import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const tones = { none: "", ok: "border-l-ok", warn: "border-l-warn", crit: "border-l-crit" };

// Layout idea from the cards in shadcn/ui's dashboard-01 block: small label, large figure, one note line.
export function Stat({ label, value, note, tone = "none" }: {
  label: string;
  value: string;
  note?: string;
  tone?: keyof typeof tones;
}) {
  return (
    <Card size="sm" className={cn("border-l-4 border-l-transparent", tones[tone])}>
      <CardContent className="flex flex-col gap-1">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
        <span className="num text-3xl font-semibold leading-none">{value}</span>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </CardContent>
    </Card>
  );
}
