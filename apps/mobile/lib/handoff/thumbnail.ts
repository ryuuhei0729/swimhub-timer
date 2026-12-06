/**
 * 動画の 1 フレームを JPEG にして、ローカルの URI を返す。作れなければ null (サムネイル無しで送る)。
 */
export async function extractVideoThumbnail(videoUri: string): Promise<string | null> {
  try {
    const { FFmpegKit, ReturnCode } =
      require("ffmpeg-kit-react-native") as typeof import("ffmpeg-kit-react-native");
    const { Paths, File } = require("expo-file-system") as typeof import("expo-file-system");
    const output = new File(Paths.cache, "handoff_thumbnail.jpg");
    if (output.exists) output.delete();

    const session = await FFmpegKit.execute(
      `-y -ss 1 -i "${videoUri}" -frames:v 1 -vf scale=640:-2 -q:v 4 "${output.uri}"`,
    );
    const returnCode = await session.getReturnCode();
    if (!ReturnCode.isSuccess(returnCode) || !output.exists) return null;
    return output.uri;
  } catch {
    return null;
  }
}
