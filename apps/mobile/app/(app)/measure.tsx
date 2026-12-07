import { Redirect } from "expo-router";

/**
 * `swimhubtimer://measure` が expo-router のルートとして解決されたときの受け皿。
 * 要求の検証と保存はルートの Linking ハンドラ (app/_layout.tsx) が済ませているので、ここはホームへ戻すだけ。
 */
export default function MeasureScreen() {
  return <Redirect href="/(app)" />;
}
