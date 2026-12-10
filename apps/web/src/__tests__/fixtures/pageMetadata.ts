/**
 * ページの metadata の robots を読む (noindex の確認用)。
 * "use client" のページは metadata を書けないので、多くは同じフォルダの layout.tsx に置く。
 * 渡した loader を順に試し、最初に metadata か generateMetadata を持つモジュールの robots を返す。
 */
import type { Metadata } from "next";

type MetadataModule = {
  metadata?: Metadata;
  generateMetadata?: (props: { params: Promise<{ locale: string }> }) => Promise<Metadata> | Metadata;
};

export async function resolveRobots(
  ...loaders: Array<() => Promise<unknown>>
): Promise<Metadata["robots"] | undefined> {
  for (const load of loaders) {
    let mod: MetadataModule;
    try {
      mod = (await load()) as MetadataModule;
    } catch {
      continue; // そのファイルが無い
    }
    if (mod.generateMetadata) {
      const meta = await mod.generateMetadata({ params: Promise.resolve({ locale: "ja" }) });
      return meta.robots;
    }
    if (mod.metadata) return mod.metadata.robots;
  }
  return undefined;
}
