// Values shared by the test config (runs in Node) and the tests (run in workerd).

/** Ticket secret used only by the tests. */
export const TEST_SECRET = 'test-only-room-ticket-secret-0123456789abcdef';

/** Video IDs that the fake oEmbed endpoint treats specially. Any other ID returns "Video <id>". */
export const VIDEOS = {
  one: 'dQw4w9WgXcQ',
  two: 'aaaaaaaaaa2',
  three: 'aaaaaaaaaa3',
  unembeddable: 'noembed0001',
  missing: 'missing0001',
  /** oEmbed answers 503: the video is added without a title. */
  offline: 'offline0001',
} as const;

/** Stands in for https://www.youtube.com/oembed so tests never touch the network. */
export function fakeOEmbed(request: Request): Response {
  const url = new URL(request.url);
  if (url.hostname !== 'www.youtube.com' || url.pathname !== '/oembed') {
    return new Response('Unexpected outbound request in tests', { status: 599 });
  }
  const id = new URL(url.searchParams.get('url') ?? 'https://x.invalid').searchParams.get('v') ?? '';
  if (id === VIDEOS.unembeddable) return new Response('Unauthorized', { status: 401 });
  if (id === VIDEOS.missing) return new Response('Not Found', { status: 404 });
  if (id === VIDEOS.offline) return new Response('Service Unavailable', { status: 503 });
  return Response.json({ title: `Video ${id}`, author_name: `Channel ${id.slice(-1)}` });
}
