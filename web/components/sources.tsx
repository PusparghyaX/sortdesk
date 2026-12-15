"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useI18n } from "@/lib/i18n";
import type { NumberSource } from "@/lib/api";

/** Every number the answer states, with the table it was read from. */
export function Sources({ numbers }: { numbers: NumberSource[] }) {
  const { t } = useI18n();
  if (!numbers.length) return null;
  return (
    <Card size="sm" id="numbers">
      <CardHeader>
        <CardTitle>{t("where_numbers")}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-32">{t("number")}</TableHead>
              <TableHead>{t("table")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {numbers.map((n, i) => (
              <TableRow key={i}>
                <TableCell className="num font-medium">{n.value}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{n.source}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
