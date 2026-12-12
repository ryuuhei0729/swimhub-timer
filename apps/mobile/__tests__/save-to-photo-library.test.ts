/**
 * saveToPhotoLibrary は旧 API を "expo-media-library/legacy" から呼ぶ。
 * expo-media-library 58 では "expo-media-library" の saveToLibraryAsync が実行時に例外を
 * 投げるため、書き出し・撮影の「フォトライブラリに保存」が iOS で必ず失敗していた。
 */
import { saveToPhotoLibrary } from "../lib/video/export-pipeline";
import { PhotoLibraryPermissionError } from "../lib/video/photo-library-errors";

const mockRequestPermissionsAsync = jest.fn();
const mockSaveToLibraryAsync = jest.fn();

jest.mock("expo-media-library/legacy", () => ({
  requestPermissionsAsync: (...args: unknown[]) => mockRequestPermissionsAsync(...args),
  saveToLibraryAsync: (...args: unknown[]) => mockSaveToLibraryAsync(...args),
}));

jest.mock("expo-media-library", () => ({
  requestPermissionsAsync: () => {
    throw new Error("expo-media-library のルートから旧 API を呼んではいけない");
  },
  saveToLibraryAsync: () => {
    throw new Error("expo-media-library のルートから旧 API を呼んではいけない");
  },
}));

beforeEach(() => {
  mockRequestPermissionsAsync.mockReset();
  mockSaveToLibraryAsync.mockReset();
});

describe("saveToPhotoLibrary", () => {
  it("追加のみの権限を求め、legacy の saveToLibraryAsync で保存する", async () => {
    mockRequestPermissionsAsync.mockResolvedValue({ status: "granted" });
    mockSaveToLibraryAsync.mockResolvedValue(undefined);

    await saveToPhotoLibrary("file:///cache/out.mp4");

    expect(mockRequestPermissionsAsync).toHaveBeenCalledWith(true);
    expect(mockSaveToLibraryAsync).toHaveBeenCalledWith("file:///cache/out.mp4");
  });

  it("権限が無ければ PhotoLibraryPermissionError を投げ、保存しない", async () => {
    mockRequestPermissionsAsync.mockResolvedValue({ status: "denied" });

    await expect(saveToPhotoLibrary("file:///cache/out.mp4")).rejects.toBeInstanceOf(
      PhotoLibraryPermissionError,
    );
    expect(mockSaveToLibraryAsync).not.toHaveBeenCalled();
  });
});
