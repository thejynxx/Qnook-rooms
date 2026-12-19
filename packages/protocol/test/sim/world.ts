// A deterministic simulation of one room: a server applying the shared rules, a network with latency
// and jitter, and browsers whose clocks are off and whose players drift, buffer and take time to seek.
// Everything runs on one simulated clock (`t`, ms), stepped in small increments.
import {
  PROTOCOL_VERSION,
  applyEnded,
  applyPlaybackIntent,
  canControl,
  change,
  initialPlaybackState,
  parseClientMessage,
  parseServerMessage,
  positionAt,
  type ClientMessage,
  type LoadableVideo,
  type PlaybackState,
  type ServerMessage,
} from '../../src';
import { SyncController, type PlayerPhase, type PlayerPort, type PlayerSnapshot } from '../../src/sync';

/** Small, seedable random numbers (mulberry32), so every run of a seed is identical. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export const between = (r: () => number, lo: number, hi: number) => lo + (hi - lo) * r();

export interface WorldOptions {
  seed: number;
  clients: number;
  /** One-way latency range per message, in ms. Each client gets its own base within this range. */
  latency: [number, number];
  /** Extra random delay per message, in ms. */
  jitter: number;
  /** How far each browser's clock may be off from the server's, in ms (±). */
  clockSkew: number;
  /** How far each player's playback speed may be off, as a fraction (±), e.g. 0.004 = 0.4 %. */
  playerDrift: number;
  /** Time a seek takes while playing, in ms. */
  seekDelay: [number, number];
  /** Time loading a new video takes, in ms. */
  loadDelay: [number, number];
  videoLength: number;
}

/** Messages in one direction arrive in order (WebSockets run over TCP), each after its own delay. */
class Channel<T> {
  private queue: Array<{ at: number; message: T }> = [];
  private lastAt = 0;
  constructor(
    private readonly delay: () => number,
    private readonly deliver: (message: T) => void,
  ) {}
  send(now: number, message: T): void {
    const at = Math.max(now + this.delay(), this.lastAt);
    this.lastAt = at;
    this.queue.push({ at, message });
  }
  step(now: number): void {
    while (this.queue[0] && this.queue[0].at <= now) this.deliver(this.queue.shift()!.message);
  }
}

/** A stand-in for the YouTube player: time moves at a slightly wrong speed, and seeks and loads take a while. */
export class SimPlayer implements PlayerPort {
  videoId: string | null = null;
  phase: PlayerPhase = 'unstarted';
  private time = 0;
  private updatedAt: number;
  private resumeAt = 0;
  private resumePhase: PlayerPhase = 'paused';
  /** Phase changes waiting to be reported, so the controller isn't re-entered mid-call. */
  readonly events: PlayerPhase[] = [];

  constructor(
    private readonly world: World,
    private readonly speed: number,
    private readonly r: () => number,
  ) {
    this.updatedAt = world.t;
  }

  private advance(): void {
    const t = this.world.t;
    if (this.phase === 'playing') {
      this.time += ((t - this.updatedAt) / 1000) * this.speed;
      if (this.time >= this.world.options.videoLength) {
        this.time = this.world.options.videoLength;
        this.setPhase('ended');
      }
    }
    if (this.phase === 'buffering' && t >= this.resumeAt) this.setPhase(this.resumePhase);
    this.updatedAt = t;
  }

  private setPhase(phase: PlayerPhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.events.push(phase);
  }

  private buffer(ms: number, then: PlayerPhase): void {
    this.resumeAt = this.world.t + ms;
    this.resumePhase = then;
    this.setPhase('buffering');
  }

  step(): void {
    this.advance();
  }

  snapshot(): PlayerSnapshot {
    this.advance();
    return { videoId: this.videoId, phase: this.phase, time: this.time, duration: this.world.options.videoLength };
  }

  load(videoId: string, startSeconds: number, play: boolean): void {
    this.advance();
    this.videoId = videoId;
    this.time = startSeconds;
    this.buffer(between(this.r, ...this.world.options.loadDelay), play ? 'playing' : 'paused');
  }

  seek(seconds: number): void {
    this.advance();
    this.time = seconds;
    const wasPlaying = this.phase === 'playing' || (this.phase === 'buffering' && this.resumePhase === 'playing');
    if (wasPlaying) this.buffer(between(this.r, ...this.world.options.seekDelay), 'playing');
  }

  play(): void {
    this.advance();
    if (this.phase === 'paused' || this.phase === 'cued' || this.phase === 'ended') this.buffer(between(this.r, 30, 150), 'playing');
    else if (this.phase === 'buffering') this.resumePhase = 'playing';
  }

  pause(): void {
    this.advance();
    if (this.phase === 'playing') this.setPhase('paused');
    else if (this.phase === 'buffering') this.resumePhase = 'paused';
  }

  /** The person drags the scrub bar in the YouTube player itself. */
  userSeek(seconds: number): void {
    this.advance();
    this.time = seconds;
  }

  /** The person clicks pause on the YouTube player itself. */
  userPause(): void {
    this.pause();
  }

  get position(): number {
    this.advance();
    return this.time;
  }
}

export class SimClient {
  readonly controller: SyncController;
  readonly player: SimPlayer;
  readonly up: Channel<string>;
  readonly down: Channel<string>;
  readonly skew: number;
  readonly notices: string[] = [];

  constructor(
    readonly world: World,
    readonly userId: string,
    r: () => number,
  ) {
    const { latency, jitter, clockSkew, playerDrift } = world.options;
    this.skew = between(r, -clockSkew, clockSkew);
    // Each direction has its own base latency (links are often asymmetric), plus jitter per message.
    const upBase = between(r, ...latency);
    const downBase = between(r, ...latency);
    this.player = new SimPlayer(world, 1 + between(r, -playerDrift, playerDrift), r);
    this.up = new Channel(() => upBase + between(r, 0, jitter), (text) => world.server.receive(this, text));
    this.down = new Channel(() => downBase + between(r, 0, jitter), (text) => {
      const message = parseServerMessage(text);
      if (!message) throw new Error(`invalid server message ${text}`);
      this.controller.onServerMessage(message);
    });
    this.controller = new SyncController({
      player: this.player,
      now: () => world.serverNow + this.skew,
      send: (message) => this.up.send(world.t, JSON.stringify(message)),
      onNotice: (text) => this.notices.push(text),
    });
  }

  step(): void {
    this.down.step(this.world.t);
    this.up.step(this.world.t);
    this.player.step();
    this.flushPlayerEvents();
  }

  flushPlayerEvents(): void {
    while (this.player.events.length > 0) this.controller.onPlayerPhase(this.player.events.shift()!);
  }
}

/** The room server, reduced to what sync needs, applying the same rules as the real one. */
export class SimServer {
  state: PlaybackState;
  readonly queue: LoadableVideo[] = [];
  /** Server times at which the playback state changed. */
  readonly changes: number[] = [];
  readonly errors: string[] = [];

  constructor(private readonly world: World) {
    this.state = initialPlaybackState(world.serverNow);
  }

  connect(client: SimClient): void {
    if (this.state.hostId === null) this.save(change(this.state, { hostId: client.userId }));
    this.send(client, {
      v: PROTOCOL_VERSION,
      type: 'snapshot',
      serverTime: this.world.serverNow,
      self: { userId: client.userId, connectionId: client.userId },
      state: this.state,
      queue: [],
      chat: [],
      members: [],
    });
  }

  private save(state: PlaybackState): void {
    this.state = state;
    this.changes.push(this.world.serverNow);
    for (const c of this.world.clients) {
      this.send(c, { v: PROTOCOL_VERSION, type: 'state', serverTime: this.world.serverNow, state });
    }
  }

  private send(client: SimClient, message: ServerMessage): void {
    client.down.send(this.world.t, JSON.stringify(message));
  }

  /** Server-side actions the test drives directly (they would come from the host's buttons). */
  setControlMode(mode: 'host' | 'everyone'): void {
    this.save(change(this.state, { controlMode: mode }));
  }

  playNow(videoId: string): void {
    const hostId = this.state.hostId ?? '';
    const result = applyPlaybackIntent(
      this.state,
      { type: 'playNow', version: this.state.version, video: { videoId, title: null, channel: null } },
      { userId: hostId, now: this.world.serverNow, upNext: null },
    );
    if (result.ok && result.changed) this.save(result.state);
  }

  receive(client: SimClient, text: string): void {
    const message: ClientMessage | null = parseClientMessage(text);
    if (!message) throw new Error(`invalid client message ${text}`);
    const now = this.world.serverNow;
    switch (message.type) {
      case 'ping':
        this.send(client, { v: PROTOCOL_VERSION, type: 'pong', clientTime: message.clientTime, serverTime: now });
        return;
      case 'play':
      case 'pause':
      case 'seek':
      case 'next': {
        const upNext = message.type === 'next' ? (this.queue[0] ?? null) : null;
        const result = applyPlaybackIntent(this.state, message, { userId: client.userId, now, upNext });
        if (!result.ok) {
          this.errors.push(`${client.userId} ${message.type}: ${result.code}`);
          this.send(client, { v: PROTOCOL_VERSION, type: 'error', code: result.code, message: result.message, intent: message.type });
          if (result.code === 'stale') this.send(client, { v: PROTOCOL_VERSION, type: 'state', serverTime: now, state: this.state });
          return;
        }
        if (upNext && result.changed) this.queue.shift();
        if (result.changed) this.save(result.state);
        return;
      }
      case 'reportStatus': {
        if (message.status !== 'ended') return;
        const result = applyEnded(this.state, { version: message.version, duration: message.duration }, now, this.queue[0] ?? null);
        if (result.action === 'ignore') return;
        if (result.action === 'advance') this.queue.shift();
        this.save(result.state);
        return;
      }
      default:
        return;
    }
  }

  canControl(userId: string): boolean {
    return canControl(this.state, userId);
  }
}

/** Simulated time starts at a realistic date, so clock values look like real ones. */
export const EPOCH = Date.UTC(2026, 11, 19);

export class World {
  /** Milliseconds since the simulation started. */
  t = 0;
  readonly server: SimServer;
  readonly clients: SimClient[] = [];

  constructor(readonly options: WorldOptions) {
    const r = rng(options.seed);
    this.server = new SimServer(this);
    for (let i = 0; i < options.clients; i++) this.clients.push(new SimClient(this, `user${i}`, r));
  }

  join(): void {
    for (const c of this.clients) {
      this.server.connect(c);
    }
  }

  /** The server's clock: the true time. */
  get serverNow(): number {
    return EPOCH + this.t;
  }

  /** Where the room says every player should be right now. */
  truth(): number {
    return positionAt(this.server.state, this.serverNow);
  }

  /** Runs the world forward to `until` (ms) in `stepMs` steps, ticking controllers every 250 ms. */
  run(until: number, onStep?: () => void, stepMs = 10): void {
    while (this.t < until) {
      this.t += stepMs;
      for (const c of this.clients) c.step();
      if (this.t % 250 === 0) {
        for (const c of this.clients) {
          c.controller.tick();
          c.flushPlayerEvents();
        }
      }
      onStep?.();
    }
  }
}
