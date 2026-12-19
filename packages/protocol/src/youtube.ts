// Turns what people paste (YouTube links or bare video IDs) into an 11-character video ID.

export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const WATCH_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/** Path prefixes whose next segment is the video ID, e.g. /shorts/<id>. */
const ID_PATH_PREFIXES = ['shorts', 'embed', 'live', 'v', 'e'];

/**
 * Returns the video ID from a YouTube link or a bare ID, or null if the input isn't one.
 * Playlists, channels and search pages return null: v1 adds single videos only.
 */
export function parseVideoId(input: string): string | null {
  const text = input.trim();
  if (VIDEO_ID_PATTERN.test(text)) return text;
  if (text.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null; // Not a URL at all.
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  let candidate: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    candidate = segments[0] ?? null;
  } else if (WATCH_HOSTS.has(host)) {
    if (segments[0] === 'watch') {
      candidate = url.searchParams.get('v');
    } else if (segments[0] !== undefined && ID_PATH_PREFIXES.includes(segments[0])) {
      candidate = segments[1] ?? null;
    }
  }
  return candidate !== null && VIDEO_ID_PATTERN.test(candidate) ? candidate : null;
}

/** The canonical watch link for a video ID. */
export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}
