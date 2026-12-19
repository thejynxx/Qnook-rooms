// Video titles and channels from YouTube's public oEmbed endpoint, which needs no API key.
import { watchUrl } from '@qnook-rooms/protocol';

export type VideoLookup =
  | { ok: true; title: string | null; channel: string | null }
  | { ok: false; code: 'unembeddable' | 'video_unavailable' };

const OEMBED = 'https://www.youtube.com/oembed';
const TIMEOUT_MS = 3000;

function clip(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length === 0 ? null : text.slice(0, max);
}

/**
 * Looks a video up. A 401 means the owner turned off embedding; 400, 403 and 404 mean the video is
 * private, removed or never existed. If YouTube can't be reached, the video is still accepted with
 * no title, and the player reports any problem when it tries to play it.
 */
export async function lookupVideo(videoId: string): Promise<VideoLookup> {
  const url = `${OEMBED}?format=json&url=${encodeURIComponent(watchUrl(videoId))}`;
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    console.warn('oEmbed lookup failed; adding without a title', { videoId, error: String(error) });
    return { ok: true, title: null, channel: null };
  }
  if (response.status === 401) return { ok: false, code: 'unembeddable' };
  if (response.status === 400 || response.status === 403 || response.status === 404) {
    return { ok: false, code: 'video_unavailable' };
  }
  if (!response.ok) {
    console.warn('oEmbed lookup returned an unexpected status; adding without a title', {
      videoId,
      status: response.status,
    });
    return { ok: true, title: null, channel: null };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    console.warn('oEmbed returned invalid JSON; adding without a title', { videoId, error: String(error) });
    return { ok: true, title: null, channel: null };
  }
  const data = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  return { ok: true, title: clip(data['title'], 200), channel: clip(data['author_name'], 100) };
}
