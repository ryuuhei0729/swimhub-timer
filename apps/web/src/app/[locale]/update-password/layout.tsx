import type { Metadata } from "next";

// 検索結果の入口は /login。手順の途中のページは出さない
export const metadata: Metadata = {
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
