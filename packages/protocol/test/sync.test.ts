import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../src/messages';
import { initialPlaybackState, type PlaybackState } from '../src/playback';
import {
  CLOCK_PINGS_PER_ROUND,
  CLOCK_PING_SPACING_MS,
  CLOCK_ROUND_INTERVAL_MS,
  ClockSync,
  SyncController,
  decideSync,
  type DriftInput,
  type PlayerPhase,
  type PlayerPort,
  type PlayerSnapshot,
} from '../src/sync';

const VIDEO = 'dQw4w9WgXcQ';
const OTHER = 'aaaaaaaaaa2';
const T0 = 1_800_000_000_000;

function roomState(patch: Partial<PlaybackState> = {}): PlaybackState {
  return {
    ...initialPlaybackState(T0),
    videoId: VIDEO,
    status: 'playing',
    anchorPosition: 10,
    anchorServerTime: T0,
    version: 4,
    hostId: 'host',
    ...patch,
  };
}

describe('ClockSync', () => {
  it('sends a round of spaced pings, then waits for the next round', () => {
    const clock = new ClockSync();
    clock.start(0);
    const sent: number[] = [];
    for (let t = 0; t <= 2_000; t += 10) {
      const at = clock.due(t);
      if (at !== null) sent.push(at);
    }
    expect(sent).toHaveLength(CLOCK_PINGS_PER_ROUND);
    expect(sent[1]! - sent[0]!).toBeGreaterThanOrEqual(CLOCK_PING_SPACING_MS);
    expect(clock.due(CLOCK_ROUND_INTERVAL_MS - 10)).toBeNull();
    expect(clock.due(CLOCK_ROUND_INTERVAL_MS)).toBe(CLOCK_ROUND_INTERVAL_MS);
  });

  it('keeps the offset from the quickest round trip and ignores pongs it never asked for', () => {
    const clock = new ClockSync();
    clock.start(0);
    const a = clock.due(0)!;
    const b = clock.due(200)!;
    clock.onPong(a, a + 5_000 + 250, a + 500); // rtt 500
    clock.onPong(b, b + 5_000 + 20, b + 40); // rtt 40: better
    clock.onPong(999, 0, 1_000); // never sent
    expect(clock.offset).toBe(5_000);
    expect(clock.rtt).toBe(40);
  });

  it('ignores a much slower sample early in a new round, but takes a full round', () => {
    const clock = new ClockSync();
    clock.start(0);
    const first = clock.due(0)!;
    clock.onPong(first, first + 5_000 + 20, first + 40);
    clock.start(30_000);
    const slow = clock.due(30_000)!;
    clock.onPong(slow, slow + 6_000 + 300, slow + 600); // rtt 600, offset 6000
    expect(clock.offset).toBe(5_000);
  });
});

describe('decideSync', () => {
  const base = (patch: Partial<DriftInput> = {}, player: Partial<PlayerSnapshot> = {}): DriftInput => ({
    state: roomState(),
    serverNow: T0 + 5_000, // Expected: 15 s.
    player: { videoId: VIDEO, phase: 'playing', time: 15, duration: 300, ...player },
    immediate: false,
    seekAllowed: true,
    lead: { seek: 0.2, load: 0.5, play: 0.1 },
    ...patch,
  });

  it('does nothing when the player is in step', () => {
    expect(decideSync(base({}, { time: 15.5 }))).toEqual([]);
  });

  it('loads the room’s video, aiming ahead by the load lead while playing', () => {
    expect(decideSync(base({}, { videoId: OTHER }))).toEqual([{ type: 'load', videoId: VIDEO, at: 15.5, play: true }]);
    expect(decideSync(base({ state: roomState({ status: 'paused' }) }, { videoId: null }))).toEqual([
      { type: 'load', videoId: VIDEO, at: 10, play: false },
    ]);
  });

  it('seeks only beyond 0.8 s, and not during the hold-off after a seek', () => {
    expect(decideSync(base({}, { time: 14.3 }))).toEqual([]);
    expect(decideSync(base({}, { time: 14.1 }))).toEqual([{ type: 'seek', to: 15.2 }]);
    expect(decideSync(base({ seekAllowed: false }, { time: 12 }))).toEqual([]);
  });

  it('lines up tighter when the room has just changed, and ignores the hold-off then', () => {
    expect(decideSync(base({ immediate: true, seekAllowed: false }, { time: 14.6 }))).toEqual([
      { type: 'seek', to: 15.2 },
    ]);
  });

  it('never corrects while buffering or showing an ad', () => {
    for (const phase of ['buffering', 'ad'] as PlayerPhase[]) {
      expect(decideSync(base({}, { phase, time: 0 }))).toEqual([]);
    }
  });

  it('plays or pauses to match the room, and lines up a paused player', () => {
    expect(decideSync(base({}, { phase: 'paused', time: 15.1 }))).toEqual([{ type: 'play' }]);
    // Starting from the wrong place: lined up first, aiming ahead by the time starting takes.
    expect(decideSync(base({}, { phase: 'paused', time: 12 }))).toEqual([{ type: 'seek', to: 15.1 }, { type: 'play' }]);
    const paused = roomState({ status: 'paused' });
    expect(decideSync(base({ state: paused }, { time: 10 }))).toEqual([{ type: 'pause' }]);
    expect(decideSync(base({ state: paused }, { phase: 'paused', time: 11 }))).toEqual([{ type: 'seek', to: 10 }]);
  });

  it('waits for the room to move on when the player reached the end', () => {
    expect(decideSync(base({}, { phase: 'ended', time: 300 }))).toEqual([]);
  });

  it('pauses a playing player when the room has nothing loaded', () => {
    expect(decideSync(base({ state: initialPlaybackState(T0) }))).toEqual([{ type: 'pause' }]);
  });
});

/** A player that records what it was told to do. */
class FakePlayer implements PlayerPort {
  calls: string[] = [];
  snap: PlayerSnapshot = { videoId: null, phase: 'unstarted', time: 0, duration: 300 };
  snapshot(): PlayerSnapshot {
    return { ...this.snap };
  }
  load(videoId: string, at: number, play: boolean): void {
    this.calls.push(`load ${videoId} ${at.toFixed(2)} ${play}`);
    this.snap = { ...this.snap, videoId, time: at, phase: play ? 'playing' : 'paused' };
  }
  seek(at: number): void {
    this.calls.push(`seek ${at.toFixed(2)}`);
    this.snap = { ...this.snap, time: at };
  }
  play(): void {
    this.calls.push('play');
    this.snap = { ...this.snap, phase: 'playing' };
  }
  pause(): void {
    this.calls.push('pause');
    this.snap = { ...this.snap, phase: 'paused' };
  }
}

function setup(self = 'host', state = roomState()) {
  let now = T0 + 5_000; // Local clock equals server clock here, so expected = 15 s.
  const player = new FakePlayer();
  const sent: ClientMessage[] = [];
  const notices: string[] = [];
  const controller = new SyncController({ player, send: (m) => sent.push(m), now: () => now, onNotice: (n) => notices.push(n) });
  const snapshot: ServerMessage = {
    v: PROTOCOL_VERSION,
    type: 'snapshot',
    serverTime: now,
    self: { userId: self, connectionId: 'c1' },
    state,
    queue: [],
    chat: [],
    members: [],
  };
  controller.onServerMessage(snapshot);
  // Answer the first ping so the clock is synced (offset 0).
  controller.tick();
  const ping = sent.find((m) => m.type === 'ping');
  if (ping?.type === 'ping') controller.onServerMessage({ v: PROTOCOL_VERSION, type: 'pong', clientTime: ping.clientTime, serverTime: ping.clientTime });
  sent.length = 0;
  return {
    controller,
    player,
    sent,
    notices,
    advance(ms: number) {
      now += ms;
      if (player.snap.phase === 'playing') player.snap.time += ms / 1000;
    },
    intents: () => sent.filter((m) => m.type !== 'ping'),
  };
}

describe('SyncController', () => {
  it('leaves the player alone until the person taps Join playback', () => {
    const s = setup();
    expect(s.player.calls).toEqual([]);
    s.controller.activate();
    expect(s.player.calls).toEqual(['load dQw4w9WgXcQ 15.50 true']);
  });

  it('does not echo its own commands back to the room', () => {
    const s = setup();
    s.controller.activate();
    s.controller.onPlayerPhase('buffering');
    s.controller.onPlayerPhase('playing');
    expect(s.intents().map((m) => m.type)).toEqual(['reportStatus', 'reportStatus']);
    s.controller.onServerMessage({ v: PROTOCOL_VERSION, type: 'state', serverTime: T0, state: roomState({ status: 'paused', version: 5 }) });
    s.controller.onPlayerPhase('paused');
    expect(s.intents().filter((m) => m.type === 'pause' || m.type === 'play')).toEqual([]);
  });

  it('turns the person’s own pause in the player into a pause for the room, and waits for the answer', () => {
    const s = setup();
    s.controller.activate();
    s.advance(1_000);
    s.player.snap.phase = 'paused';
    s.controller.onPlayerPhase('paused');
    expect(s.intents().filter((m) => m.type === 'pause')).toEqual([{ v: PROTOCOL_VERSION, type: 'pause', version: 4 }]);
    s.player.calls.length = 0;
    for (let i = 0; i < 8; i++) {
      s.advance(250);
      s.controller.tick();
    }
    expect(s.player.calls).toEqual([]); // Not pulled back to playing while the room answers.
  });

  it('puts the player back, with a notice, when the person may not control playback', () => {
    const s = setup('member');
    s.controller.activate();
    s.advance(1_000);
    s.player.calls.length = 0;
    s.player.snap.phase = 'paused';
    s.controller.onPlayerPhase('paused');
    expect(s.intents().filter((m) => m.type === 'pause')).toEqual([]);
    expect(s.player.calls).toContain('play');
    expect(s.notices).toHaveLength(1);
  });

  it('spots a seek in the player and sends it to the room', () => {
    const s = setup();
    s.controller.activate();
    s.controller.onPlayerPhase('playing'); // The load finished.
    s.advance(1_000);
    s.controller.tick();
    s.advance(250);
    s.controller.tick();
    s.player.snap.time = 120;
    s.advance(250);
    s.controller.tick();
    const seek = s.intents().find((m) => m.type === 'seek');
    expect(seek).toMatchObject({ type: 'seek', version: 4 });
    expect(seek?.type === 'seek' ? seek.position : 0).toBeCloseTo(120.25, 1);
  });

  it('reports the end of a video with its duration, and status changes once each', () => {
    const s = setup();
    s.controller.activate();
    s.controller.onPlayerPhase('buffering');
    s.controller.onPlayerPhase('buffering');
    s.controller.onPlayerPhase('ended');
    expect(s.intents()).toEqual([
      { v: PROTOCOL_VERSION, type: 'reportStatus', version: 4, status: 'buffering' },
      { v: PROTOCOL_VERSION, type: 'reportStatus', version: 4, status: 'ended', duration: 300 },
    ]);
  });

  it('sends room controls with the version it last saw', () => {
    const s = setup();
    s.controller.seek(42);
    s.controller.next();
    expect(s.intents()).toEqual([
      { v: PROTOCOL_VERSION, type: 'seek', version: 4, position: 42 },
      { v: PROTOCOL_VERSION, type: 'next', version: 4 },
    ]);
  });

  it('undoes a refused action when the room says it is not allowed', () => {
    const s = setup('member');
    s.controller.activate();
    s.player.calls.length = 0;
    s.player.snap.time = 50;
    s.controller.onServerMessage({ v: PROTOCOL_VERSION, type: 'error', code: 'forbidden', message: 'Only the host controls playback right now' });
    expect(s.notices).toEqual(['Only the host controls playback right now']);
    expect(s.player.calls[0]).toMatch(/^seek 15\./);
  });
});
