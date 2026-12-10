"use client";

import { CheckCircle2 } from "lucide-react";
import type { TFunction } from "i18next";
import type { PasswordChecks } from "@/lib/passwordValidator";

export function PasswordRequirementsList({
  checks,
  t,
}: {
  checks: PasswordChecks;
  t: TFunction;
}) {
  const items: { key: keyof PasswordChecks; label: string }[] = [
    { key: "minLength", label: t("auth.passwordRequirements.minLength") },
    { key: "lowercase", label: t("auth.passwordRequirements.lowercase") },
    { key: "uppercase", label: t("auth.passwordRequirements.uppercase") },
    { key: "digit", label: t("auth.passwordRequirements.digit") },
    { key: "symbol", label: t("auth.passwordRequirements.symbol") },
  ];
  return (
    <div className="space-y-1 rounded-lg border border-border bg-muted/30 p-3">
      <p className="text-xs font-medium text-muted-foreground">
        {t("auth.passwordRequirements.title")}
      </p>
      <ul className="space-y-1">
        {items.map(({ key, label }) => {
          const met = checks[key];
          return (
            <li
              key={key}
              className={`flex items-center gap-2 text-xs ${
                met ? "text-emerald-600" : "text-muted-foreground"
              }`}
            >
              {met ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <span
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 rounded-full border border-border"
                />
              )}
              <span>{label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
