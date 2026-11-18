// Development proof only; normal builds retain the established player.
// The build pins this value in both main and renderer, so export and preview agree.
export const experimentalMotionPlayer =
  process.env.NAMI_MOTION_PLAYER === "hyperframes";
