/** 本体の VideoUploader と同じ上限 */
export const HANDOFF_VIDEO_MAX_BYTES = 200 * 1024 * 1024;
export const HANDOFF_VIDEO_MAX_SECONDS = 600;

export function exceedsHandoffVideoLimits(video: { sizeBytes: number; durationSec: number }): boolean {
  return video.sizeBytes > HANDOFF_VIDEO_MAX_BYTES || video.durationSec > HANDOFF_VIDEO_MAX_SECONDS;
}
