import { describe, expect, it } from 'vitest';
import { initialPlaybackState, type PlaybackState } from '../src/playback';
import { applyEnded, applyPlaybackIntent, type RuleContext } from '../src/rules';

const NOW = 1_800_000_000_000;
const video = { videoId: 'dQw4w9WgXcQ', title: 'A', channel: 'B' };
const next = { videoId: 'aaaaaaaaaa2', title: 'C', channel: 'D' };

const loaded: PlaybackState = {
  ...initialPlaybackState(NOW),
  ...video,
  hostId: 'host',
  version: 3,
  anchorPosition: 20,
  anchorServerTime: NOW - 10_000,
  status: 'playing',
};
const ctx = (patch: Partial<RuleContext> = {}): RuleContext => ({ userId: 'host', now: NOW, upNext: null, ...patch });

describe('applyPlaybackIntent', () => {
  it('checks permission before the version', () => {
    expect(applyPlaybackIntent(loaded, { type: 'pause', version: 0 }, ctx({ userId: 'member' }))).toMatchObject({
      ok: false,
      code: 'forbidden',
    });
    expect(applyPlaybackIntent(loaded, { type: 'pause', version: 0 }, ctx())).toMatchObject({ ok: false, code: 'stale' });
  });

  it('pauses where the room clock had the video, and resumes from there', () => {
    const paused = applyPlaybackIntent(loaded, { type: 'pause', version: 3 }, ctx());
    expect(paused).toMatchObject({ ok: true, changed: true, state: { status: 'paused', anchorPosition: 30, version: 4 } });
    if (!paused.ok) return;
    const resumed = applyPlaybackIntent(paused.state, { type: 'play', version: 4 }, ctx({ now: NOW + 60_000 }));
    expect(resumed).toMatchObject({ ok: true, state: { status: 'playing', anchorPosition: 30, anchorServerTime: NOW + 60_000 } });
  });

  it('treats repeats as no change', () => {
    expect(applyPlaybackIntent(loaded, { type: 'play', version: 3 }, ctx())).toEqual({ ok: true, state: loaded, changed: false });
  });

  it('lets anyone control in "everyone" mode, but only the host change the mode', () => {
    const open = { ...loaded, controlMode: 'everyone' as const };
    expect(applyPlaybackIntent(open, { type: 'seek', version: 3, position: 5 }, ctx({ userId: 'member' }))).toMatchObject({ ok: true });
    expect(applyPlaybackIntent(open, { type: 'setControlMode', version: 3, mode: 'host' }, ctx({ userId: 'member' }))).toMatchObject({
      ok: false,
      code: 'forbidden',
    });
  });

  it('refuses play, pause and seek with nothing loaded, and next with an empty queue', () => {
    const empty = { ...initialPlaybackState(NOW), hostId: 'host' };
    expect(applyPlaybackIntent(empty, { type: 'play', version: 0 }, ctx())).toMatchObject({ ok: false, code: 'nothing_playing' });
    expect(applyPlaybackIntent(empty, { type: 'next', version: 0 }, ctx())).toMatchObject({ ok: false, code: 'queue_empty' });
    expect(applyPlaybackIntent(empty, { type: 'next', version: 0 }, ctx({ upNext: next }))).toMatchObject({
      ok: true,
      state: { videoId: next.videoId, status: 'playing', anchorPosition: 0 },
    });
  });
});

describe('applyEnded', () => {
  const nearEnd = { ...loaded, anchorPosition: 199, anchorServerTime: NOW };
  it('ignores early, stale and duration-less reports', () => {
    expect(applyEnded(loaded, { version: 3, duration: 200 }, NOW, next)).toEqual({ action: 'ignore' });
    expect(applyEnded(nearEnd, { version: 2, duration: 200 }, NOW, next)).toEqual({ action: 'ignore' });
    expect(applyEnded(nearEnd, { version: 3, duration: undefined }, NOW, next)).toEqual({ action: 'ignore' });
  });

  it('moves to the next video, or pauses at the end when there is none', () => {
    expect(applyEnded(nearEnd, { version: 3, duration: 200 }, NOW, next)).toMatchObject({
      action: 'advance',
      state: { videoId: next.videoId, status: 'playing', anchorPosition: 0, version: 4 },
    });
    expect(applyEnded(nearEnd, { version: 3, duration: 200 }, NOW, null)).toMatchObject({
      action: 'stop',
      state: { status: 'paused', anchorPosition: 200 },
    });
  });
});
