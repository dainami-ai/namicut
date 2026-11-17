export type CaptureRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};
export type CaptureSelection = {
  kind: "display" | "window";
  sourceId: number;
  region?: CaptureRegion;
};
export function captureDimensions(source: any, region?: CaptureRegion) {
  const logicalWidth = source?.logicalWidth || source?.width || 1280;
  const logicalHeight = source?.logicalHeight || source?.height || 720;
  const scale =
    source?.pixelScale ||
    (source?.logicalWidth ? source.width / source.logicalWidth : 1);
  const even = (n: number) =>
    Math.max(16, Math.min(7680, Math.floor(n / 2) * 2));
  return {
    width: even((region?.width || logicalWidth) * scale),
    height: even((region?.height || logicalHeight) * scale),
    logicalWidth,
    logicalHeight,
  };
}
export function validRegion(r: CaptureRegion, width: number, height: number) {
  return (
    r &&
    [r.x, r.y, r.width, r.height].every(Number.isFinite) &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.width >= 16 &&
    r.height >= 16 &&
    r.x + r.width <= width &&
    r.y + r.height <= height
  );
}

export const CAPTURE_FRAME_RATES = [24, 30, 60] as const;
export function captureFrameRate(value: unknown): number {
  if (value === undefined) return 30;
  if (!CAPTURE_FRAME_RATES.includes(value as 24 | 30 | 60))
    throw new Error("Choose a screen recording frame rate of 24, 30 or 60 FPS");
  return value as number;
}
