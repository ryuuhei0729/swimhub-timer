/** ローカルファイルの大きさ (バイト) */
export function getLocalFileSize(uri: string): number {
  const { File } = require("expo-file-system") as typeof import("expo-file-system");
  return new File(uri).size;
}

/**
 * ローカルファイルを署名付き URL に PUT する。onProgress には 0〜1 を渡す。
 * 2xx 以外は throw する。
 */
export async function uploadFileWithProgress(params: {
  fileUri: string;
  uploadUrl: string;
  contentType: string;
  onProgress?: (fraction: number) => void;
}): Promise<void> {
  const FileSystem = await import("expo-file-system/legacy");
  const task = FileSystem.createUploadTask(
    params.uploadUrl,
    params.fileUri,
    {
      httpMethod: "PUT",
      headers: { "Content-Type": params.contentType },
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    },
    ({ totalBytesSent, totalBytesExpectedToSend }) => {
      if (totalBytesExpectedToSend > 0) params.onProgress?.(totalBytesSent / totalBytesExpectedToSend);
    },
  );
  const result = await task.uploadAsync();
  if (!result || result.status < 200 || result.status >= 300) {
    throw new Error(`upload failed: ${result?.status ?? "no response"}`);
  }
}
