import { describe, expect, it } from 'vitest';
import { parseVideoId, watchUrl } from '../src/youtube';

const ID = 'dQw4w9WgXcQ';

describe('parseVideoId', () => {
  it('reads every common link shape', () => {
    for (const input of [
      ID,
      `  ${ID}  `,
      `https://www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/watch?feature=share&v=${ID}&t=42s`,
      `http://youtube.com/watch?v=${ID}`,
      `www.youtube.com/watch?v=${ID}`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://music.youtube.com/watch?v=${ID}&list=RD`,
      `https://youtu.be/${ID}`,
      `https://youtu.be/${ID}?si=abc&t=10`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://www.youtube.com/embed/${ID}?start=5`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `https://www.youtube.com/live/${ID}`,
    ]) {
      expect(parseVideoId(input), input).toBe(ID);
    }
  });

  it('rejects other sites, channels, playlists and junk', () => {
    for (const input of [
      '',
      'hello world',
      `https://example.com/watch?v=${ID}`,
      `https://youtube.com.evil.test/watch?v=${ID}`,
      'https://www.youtube.com/@channel',
      'https://www.youtube.com/playlist?list=PL123',
      'https://www.youtube.com/watch?v=tooShort',
      `javascript:alert(1)//${ID}`,
      `ftp://youtu.be/${ID}`,
    ]) {
      expect(parseVideoId(input), input).toBeNull();
    }
  });

  it('builds the canonical watch link', () => {
    expect(watchUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
  });
});
