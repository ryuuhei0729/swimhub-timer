import React from "react";
import { Text, Linking, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { colors, fontSize } from "../../lib/theme";

/** 規約とプライバシーポリシーへの同意文。文中の語をリンクにする。 */
export function LegalAgreement() {
  const { t } = useTranslation();
  const full = t("auth.termsAgree");
  const tokens = [
    { text: t("auth.terms"), url: "https://timer.swim-hub.app/terms" },
    { text: t("privacy.title"), url: "https://timer.swim-hub.app/privacy" },
  ];
  const result: React.ReactNode[] = [];
  let remaining = full;
  let key = 0;
  while (remaining.length > 0) {
    let earliest = -1;
    let matched: (typeof tokens)[number] | null = null;
    for (const token of tokens) {
      const idx = remaining.indexOf(token.text);
      if (idx !== -1 && (earliest === -1 || idx < earliest)) {
        earliest = idx;
        matched = token;
      }
    }
    if (matched === null) {
      result.push(remaining);
      break;
    }
    if (earliest > 0) {
      result.push(remaining.slice(0, earliest));
    }
    const { url, text } = matched;
    result.push(
      <Text key={key++} style={styles.link} onPress={() => Linking.openURL(url)}>
        {text}
      </Text>,
    );
    remaining = remaining.slice(earliest + text.length);
  }
  return <Text style={styles.text}>{result}</Text>;
}

const styles = StyleSheet.create({
  text: {
    fontSize: fontSize.xs,
    color: "#9CA3AF",
    textAlign: "center",
    lineHeight: 18,
  },
  link: {
    color: colors.primary,
    fontWeight: "500",
  },
});
