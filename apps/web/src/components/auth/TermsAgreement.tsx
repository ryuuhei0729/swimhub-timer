"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslation } from "react-i18next";

export function TermsAgreement() {
  const { t } = useTranslation();
  const params = useParams();
  const locale = (params.locale as string) || "ja";
  const full = t("auth.termsAgree");
  const terms = t("auth.terms");
  const privacy = t("privacy.title");
  const parts = full.split(new RegExp(`(${terms}|${privacy})`));
  return (
    <p className="text-center text-xs text-muted-foreground">
      {parts.map((part, i) => {
        if (part === terms) {
          return (
            <Link key={i} href={`/${locale}/terms`} className="text-primary underline hover:text-primary/80">
              {terms}
            </Link>
          );
        }
        if (part === privacy) {
          return (
            <Link key={i} href={`/${locale}/privacy`} className="text-primary underline hover:text-primary/80">
              {privacy}
            </Link>
          );
        }
        return part;
      })}
    </p>
  );
}
