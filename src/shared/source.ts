export type SourceKind = "sample" | "direct" | "file" | "netflix" | "prime";

export interface RoomSource {
  kind: SourceKind;
  syncMode: "auto" | "companion";
  label: string;
  url?: string;
  durationSeconds?: number;
}

export const SAMPLE_VIDEO_URL = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

export const DEFAULT_ROOM_SOURCE: RoomSource = {
  kind: "sample",
  syncMode: "auto",
  label: "CC0 Sample Clip",
};

const EXCLUDED_MIRROR_DOMAINS = ["netmirror.gg", "net11.cc"];

const NETFLIX_HOSTS = new Set(["netflix.com", "www.netflix.com"]);

const PRIME_DIRECT_HOSTS = new Set(["primevideo.com", "www.primevideo.com"]);

const AMAZON_VIDEO_HOSTS = new Set([
  "amazon.com",
  "www.amazon.com",
  "amazon.in",
  "www.amazon.in",
  "amazon.co.uk",
  "www.amazon.co.uk",
  "amazon.de",
  "www.amazon.de",
  "amazon.co.jp",
  "www.amazon.co.jp",
  "amazon.ca",
  "www.amazon.ca",
  "amazon.com.au",
  "www.amazon.com.au",
]);

export const SCREENING_TITLE_REGEX = /^[\p{L}\p{N} _'.,:&!?()-]+$/u;

export function parseScreeningTitle(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 60 || !SCREENING_TITLE_REGEX.test(trimmed)) return null;
  return trimmed;
}

export class SourceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceValidationError";
  }
}

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

function isExcludedMirrorHost(hostname: string): boolean {
  const lower = normalizeHost(hostname);
  return EXCLUDED_MIRROR_DOMAINS.some((domain) => lower === domain || lower.endsWith(`.${domain}`));
}

function isPrivateIpv4(address: string): boolean {
  if (address === "0.0.0.0") return true;
  if (/^127\./.test(address) || /^10\./.test(address) || /^192\.168\./.test(address) || /^169\.254\./.test(address)) {
    return true;
  }
  const match172 = /^172\.(\d{1,3})\./.exec(address);
  if (match172) {
    const secondOctet = Number(match172[1]);
    if (secondOctet >= 16 && secondOctet <= 31) return true;
  }
  return false;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = normalizeHost(hostname);
  if (
    !lower ||
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  if (isPrivateIpv4(lower)) return true;

  if (lower.includes(":")) {
    if (lower === "::" || lower === "::1" || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(lower)) {
      return true;
    }
    if (/^f[cd][0-9a-f]{0,2}:/.test(lower) || /^fe[89ab][0-9a-f]:/.test(lower)) {
      return true;
    }
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
    if (mappedHex) {
      const high = Number.parseInt(mappedHex[1]!, 16);
      const low = Number.parseInt(mappedHex[2]!, 16);
      const ipv4 = `${(high >> 8) & 255}.${high & 255}.${(low >> 8) & 255}.${low & 255}`;
      if (isPrivateIpv4(ipv4)) return true;
    }
    const mappedDots = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mappedDots && isPrivateIpv4(mappedDots[1]!)) {
      return true;
    }
  }
  return false;
}

function isOfficialNetflixHost(hostname: string): boolean {
  const raw = hostname.toLowerCase();
  return !raw.endsWith(".") && NETFLIX_HOSTS.has(raw);
}

function isPrimeVideoUrl(url: URL): boolean {
  const raw = url.hostname.toLowerCase();
  if (raw.endsWith(".")) return false;
  if (PRIME_DIRECT_HOSTS.has(raw)) return true;
  if (!AMAZON_VIDEO_HOSTS.has(raw)) return false;
  return /^\/(gp\/video|Prime-Video|minitv)(\/|$)/i.test(url.pathname);
}

function parseSafeHttpsUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new SourceValidationError("Enter a complete https:// link.");
  }
  if (parsed.protocol !== "https:") {
    throw new SourceValidationError("Only https:// links are allowed.");
  }
  if (parsed.username || parsed.password) {
    throw new SourceValidationError("Links cannot include login credentials.");
  }
  if (isExcludedMirrorHost(parsed.hostname)) {
    throw new SourceValidationError(
      "Unverified mirror sites (such as NetMirror or net11) are excluded. Use an official provider link or a rights-cleared HTTPS video.",
    );
  }
  return parsed;
}

export function resolveRoomSource(input: {
  kind: SourceKind;
  label?: string;
  url?: string;
  durationMinutes?: number;
}): RoomSource {
  const customLabel = input.label?.trim();
  const durationSeconds = Math.min(600, Math.max(1, Math.round(input.durationMinutes ?? 120))) * 60;

  switch (input.kind) {
    case "sample":
      return { ...DEFAULT_ROOM_SOURCE };

    case "file":
      return {
        kind: "file",
        syncMode: "auto",
        label: customLabel || "Same local video file",
      };

    case "direct": {
      if (!input.url?.trim()) {
        throw new SourceValidationError("Paste a direct https:// video link (.mp4 or .webm).");
      }
      const parsed = parseSafeHttpsUrl(input.url);
      if (isPrivateOrLocalHost(parsed.hostname)) {
        throw new SourceValidationError("Use a public https:// media link, or switch to Local video file mode.");
      }
      const normalizedHost = normalizeHost(parsed.hostname);
      if (NETFLIX_HOSTS.has(normalizedHost) || isPrimeVideoUrl(parsed) || AMAZON_VIDEO_HOSTS.has(normalizedHost)) {
        throw new SourceValidationError(
          "Subscription services cannot stream inside an HTML5 video tag. Choose Netflix or Prime Video companion mode instead.",
        );
      }
      return {
        kind: "direct",
        syncMode: "auto",
        label: customLabel || normalizedHost,
        url: parsed.toString(),
      };
    }

    case "netflix": {
      const raw = input.url?.trim();
      const parsed = raw ? parseSafeHttpsUrl(raw) : new URL("https://www.netflix.com/");
      if (!isOfficialNetflixHost(parsed.hostname)) {
        throw new SourceValidationError("Enter an official https://www.netflix.com link, or leave it blank to open Netflix.");
      }
      return {
        kind: "netflix",
        syncMode: "companion",
        label: customLabel || "Netflix",
        url: parsed.toString(),
        durationSeconds,
      };
    }

    case "prime": {
      const raw = input.url?.trim();
      const parsed = raw ? parseSafeHttpsUrl(raw) : new URL("https://www.primevideo.com/");
      if (!isPrimeVideoUrl(parsed)) {
        throw new SourceValidationError(
          "Enter an official https://www.primevideo.com or Amazon Prime Video link, or leave it blank to open Prime Video.",
        );
      }
      return {
        kind: "prime",
        syncMode: "companion",
        label: customLabel || "Prime Video",
        url: parsed.toString(),
        durationSeconds,
      };
    }
  }
}

export function safeExternalHref(source: RoomSource): string | null {
  if (!source.url) return null;
  try {
    const parsed = new URL(source.url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    if (isExcludedMirrorHost(parsed.hostname)) return null;
    if (source.kind === "netflix" && !isOfficialNetflixHost(parsed.hostname)) return null;
    if (source.kind === "prime" && !isPrimeVideoUrl(parsed)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
