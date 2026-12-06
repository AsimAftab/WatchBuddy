export const SESSION_TTL_MS = 4 * 60 * 60 * 1000;

export function isSessionExpired(createdAt: number, now: number): boolean {
  return now >= createdAt + SESSION_TTL_MS;
}
