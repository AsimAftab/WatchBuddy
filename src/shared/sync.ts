export interface PlaybackAnchor {
  position: number;
  playing: boolean;
  anchorServerTime: number;
}

export function targetPosition(
  playback: PlaybackAnchor,
  estimatedServerTime: number,
  duration: number,
  loop = true,
): number {
  const elapsed = playback.playing ? Math.max(0, estimatedServerTime - playback.anchorServerTime) / 1000 : 0;
  const position = Math.max(0, playback.position + elapsed);
  if (!Number.isFinite(duration) || duration <= 0) return position;
  return loop ? position % duration : Math.min(position, duration);
}

export function correctionFor(driftSeconds: number): { seek: boolean; playbackRate: number } {
  if (!Number.isFinite(driftSeconds)) return { seek: false, playbackRate: 1 };
  if (Math.abs(driftSeconds) > 0.9) return { seek: true, playbackRate: 1 };
  const adjustment = Math.max(-0.05, Math.min(0.05, driftSeconds * 0.04));
  return { seek: false, playbackRate: 1 + adjustment };
}
