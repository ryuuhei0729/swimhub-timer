/** ローカルファイルが実在するか (書き出し済みの動画を引き継ぐ前の確認) */
export function localFileExists(uri: string): boolean {
  try {
    const { File } = require("expo-file-system") as typeof import("expo-file-system");
    return new File(uri).exists;
  } catch {
    return false;
  }
}
