import { describe, expect, it } from 'vitest';
import { initialPlaybackState, positionAt, type PlaybackState } from '../src/playback';
import { cleanChatText, codePointLength } from '../src/text';

const playing: PlaybackState = {
  ...initialPlaybackState(0),
  videoId: 'dQw4w9WgXcQ',
  status: 'playing',
  anchorPosition: 30,
  anchorServerTime: 10_000,
};

describe('positionAt', () => {
  it('moves on from the anchor while playing', () => {
    expect(positionAt(playing, 10_000)).toBe(30);
    expect(positionAt(playing, 12_500)).toBe(32.5);
    expect(positionAt({ ...playing, rate: 2 }, 12_500)).toBe(35);
  });

  it('never goes back before the anchor if the clock is behind', () => {
    expect(positionAt(playing, 9_000)).toBe(30);
  });

  it('stays at the anchor while paused or with nothing loaded', () => {
    expect(positionAt({ ...playing, status: 'paused' }, 99_000)).toBe(30);
    expect(positionAt({ ...playing, videoId: null }, 99_000)).toBe(30);
  });

  it('starts rooms empty, paused and host-controlled', () => {
    expect(initialPlaybackState(5)).toMatchObject({ videoId: null, status: 'paused', version: 0, controlMode: 'host' });
  });
});

describe('chat text', () => {
  it('removes control and direction-override characters, keeps newlines, trims', () => {
    expect(cleanChatText('  a\u0000b\tc\r\nd\u202Ee\u200B  ')).toBe('ab c\nde');
  });

  it('collapses long runs of blank lines', () => {
    expect(cleanChatText('a\n\n\n\n\nb')).toBe('a\n\nb');
  });

  it('counts emoji as one character each', () => {
    expect(codePointLength('😀😀')).toBe(2);
  });
});
