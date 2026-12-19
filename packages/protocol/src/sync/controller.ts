// Keeps one browser's player in step with the room. It knows nothing about YouTube or WebSockets:
// the room page plugs in a player and a send function, and calls tick() a few times a second.
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../messages';
import { canControl } from '../rules';
import type { PlaybackState } from '../playback';
import { ClockSync } from './clock-sync';
import {
  DRIFT_CHECK_INTERVAL_MS,
  DRIFT_TOLERANCE_SECONDS,
  LANDING_TOLERANCE_SECONDS,
  SEEK_HOLD_OFF_MS,
  decideSync,
  expectedPosition,
  type PlayerPhase,
  type Lead,
  type PlayerSnapshot,
  type SyncAction,
} from './drift';

/** The player, as the controller sees it. The room page wraps the YouTube IFrame player in this. */
export interface PlayerPort {
  snapshot(): PlayerSnapshot;
  load(videoId: string, startSeconds: number, play: boolean): void;
  seek(seconds: number): void;
  play(): void;
  pause(): void;
}

/** A client message without the protocol version, which the controller adds. */
type Outgoing = ClientMessage extends infer M ? (M extends unknown ? Omit<M, 'v'> : never) : never;

export interface SyncControllerOptions {
  player: PlayerPort;
  send: (message: ClientMessage) => void;
  /** This browser's clock, in ms. Injected so tests and the simulation can control time. */
  now?: () => number;
  /** Short messages for the person, e.g. when they try to control playback without permission. */
  onNotice?: (text: string) => void;
}

/** A jump of more than this between two samples, not caused by us, is the person seeking. */
export const USER_SEEK_JUMP_SECONDS = 1.5;
/** For this long after we command the player, its state changes are treated as ours. */
const COMMAND_QUIET_MS = 600;
/** After the person acts on the player itself, wait this long for the room to confirm before correcting. */
const AWAIT_CONFIRM_MS = 3000;
/** Starting guesses, in seconds, for how long a seek and a video load take here; learned as they happen. */
const INITIAL_LEAD: Lead = { seek: 0.2, load: 0.5, play: 0.1 };
const MAX_LEAD = 3;
/** Extra seeks allowed after a seek or load to land within LANDING_TOLERANCE_SECONDS. */
const MAX_LANDING_RETRIES = 2;

export class SyncController {
  private readonly player: PlayerPort;
  private readonly sendRaw: (message: ClientMessage) => void;
  private readonly now: () => number;
  private readonly onNotice: (text: string) => void;
  readonly clock = new ClockSync();

  private state: PlaybackState | null = null;
  private selfId: string | null = null;
  private active = false;
  private holdUntil = 0;
  private quietUntil = 0;
  /** Set when the person changed the player directly and the room hasn't answered yet. */
  private awaitingUntil = 0;
  private nextCheckAt = 0;
  /** How far ahead to aim, per kind of jump, so the player lands where the room will be when it resumes. */
  private readonly lead: Lead = { ...INITIAL_LEAD };
  /** A seek, load or start we issued, until the player is playing again: for learning `lead`. */
  private pendingSeek: { at: number; kind: keyof Lead } | null = null;
  private lastSample: { time: number; phase: PlayerPhase; at: number } | null = null;
  /** When to run the one tighter check after a seek or load lands, or 0 for none pending. */
  private landingCheckAt = 0;
  /** Landing retries left for the current seek or load, so retries can't go on forever. */
  private retriesLeft = MAX_LANDING_RETRIES;
  private lastReported: string | null = null;
  /** Corrective seeks this controller has made, for tests and diagnostics. */
  corrections = 0;

  constructor(options: SyncControllerOptions) {
    this.player = options.player;
    this.sendRaw = options.send;
    this.now = options.now ?? (() => Date.now());
    this.onNotice = options.onNotice ?? (() => undefined);
  }

  // ---------- Inputs ----------

  /** Feed every message from the room server here. */
  onServerMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'snapshot':
        this.selfId = message.self.userId;
        this.state = message.state;
        this.clock.start(this.now());
        this.reconcile(true);
        return;
      case 'state':
        this.state = message.state;
        this.awaitingUntil = 0;
        this.reconcile(true);
        return;
      case 'pong':
        this.clock.onPong(message.clientTime, message.serverTime, this.now());
        return;
      case 'error':
        if (message.code === 'forbidden') {
          this.onNotice(message.message);
          this.awaitingUntil = 0;
          this.reconcile(true); // Undo what the person tried locally.
        }
        return;
      default:
        return;
    }
  }

  /**
   * The person tapped Join playback. Browsers only allow sound after a tap, so nothing plays before
   * this. Call it from inside the tap handler.
   */
  activate(): void {
    this.active = true;
    this.reconcile(true);
  }

  /** Call whenever the player's state changes. */
  onPlayerPhase(phase: PlayerPhase): void {
    const now = this.now();
    this.reportPhase(phase);
    if (phase === 'playing' && this.pendingSeek) {
      // Learn how long a seek or load takes here, so the next one aims that far ahead.
      const { kind, at } = this.pendingSeek;
      const took = (now - at) / 1000;
      this.lead[kind] = Math.min(MAX_LEAD, Math.max(0, this.lead[kind] * 0.6 + took * 0.4));
      this.pendingSeek = null;
      this.landingCheckAt = this.retriesLeft > 0 ? now + SEEK_HOLD_OFF_MS : 0;
    }
    this.lastSample = null; // A state change breaks the line used to spot seeks.

    const state = this.state;
    if (!state || !this.active || now < this.quietUntil) return;
    // Echo suppression: only a change that moves the player away from the room is the person's own.
    const awayFromRoom =
      (phase === 'paused' && state.status === 'playing') || (phase === 'playing' && state.status === 'paused');
    if (!awayFromRoom) return;
    if (this.mayControl()) {
      this.awaitingUntil = now + AWAIT_CONFIRM_MS;
      this.intent(phase === 'paused' ? { type: 'pause', version: state.version } : { type: 'play', version: state.version });
    } else {
      this.onNotice('Only the host controls playback right now');
      this.reconcile(true);
    }
  }

  /** Call 4 or more times a second. Sends clock pings, spots the person seeking, and corrects drift. */
  tick(): void {
    const now = this.now();
    const pingAt = this.clock.due(now);
    if (pingAt !== null) this.sendRaw({ v: PROTOCOL_VERSION, type: 'ping', clientTime: pingAt });
    if (!this.active || !this.state) return;

    if (this.detectUserSeek(now)) return;
    if (now < this.awaitingUntil) return;
    if (this.landingCheckAt !== 0 && now >= this.landingCheckAt) {
      this.landingCheckAt = 0;
      this.retriesLeft--;
      this.reconcile(false, LANDING_TOLERANCE_SECONDS);
      return;
    }
    if (now >= this.nextCheckAt) {
      this.nextCheckAt = now + DRIFT_CHECK_INTERVAL_MS;
      this.reconcile(false);
    }
  }

  // ---------- The person's own controls (buttons on the room page) ----------

  play(): void {
    if (this.state) this.intent({ type: 'play', version: this.state.version });
  }

  pause(): void {
    if (this.state) this.intent({ type: 'pause', version: this.state.version });
  }

  seek(position: number): void {
    if (this.state) this.intent({ type: 'seek', version: this.state.version, position: Math.max(0, position) });
  }

  next(): void {
    if (this.state) this.intent({ type: 'next', version: this.state.version });
  }

  /** Where the room says the video should be now, or null before the clock is synced. */
  expectedNow(): number | null {
    const offset = this.clock.offset;
    if (!this.state || offset === null) return null;
    return expectedPosition(this.state, this.now() + offset);
  }

  get currentState(): PlaybackState | null {
    return this.state;
  }

  // ---------- Internals ----------

  private mayControl(): boolean {
    return this.state !== null && this.selfId !== null && canControl(this.state, this.selfId);
  }

  private intent(message: Outgoing): void {
    this.sendRaw({ v: PROTOCOL_VERSION, ...message } as ClientMessage);
  }

  /** Brings the player in line with the room. `immediate` for a change the server just announced. */
  private reconcile(immediate: boolean, tolerance?: number): void {
    const state = this.state;
    const offset = this.clock.offset;
    if (!state || !this.active) return;
    // Before the first pong, the browser's own clock is the best guess; the first drift check fixes it.
    const now = this.now();
    const actions = decideSync({
      state,
      serverNow: now + (offset ?? 0),
      player: this.player.snapshot(),
      immediate,
      seekAllowed: now >= this.holdUntil,
      lead: { ...this.lead },
      ...(tolerance === undefined ? {} : { tolerance }),
    });
    for (const action of actions) this.apply(action, now, immediate, tolerance !== undefined);
  }

  private apply(action: SyncAction, now: number, immediate: boolean, landingRetry: boolean): void {
    this.quietUntil = now + COMMAND_QUIET_MS;
    if ((action.type === 'seek' || action.type === 'load') && !landingRetry) this.retriesLeft = MAX_LANDING_RETRIES;
    this.lastSample = null;
    switch (action.type) {
      case 'load':
        this.holdUntil = now + SEEK_HOLD_OFF_MS;
        this.pendingSeek = action.play ? { at: now, kind: 'load' } : null;
        this.player.load(action.videoId, Math.max(0, action.at), action.play);
        return;
      case 'seek':
        this.holdUntil = now + SEEK_HOLD_OFF_MS;
        if (this.state?.status === 'playing') this.pendingSeek = { at: now, kind: 'seek' };
        if (!immediate) this.corrections++;
        this.player.seek(Math.max(0, action.to));
        return;
      case 'play':
        // Starting takes a moment too: learn how long, and check where the player lands.
        this.pendingSeek = { at: now, kind: 'play' };
        this.player.play();
        return;
      case 'pause':
        this.player.pause();
        return;
    }
  }

  /**
   * The YouTube player has no seek event, so a seek shows up as a jump in its time that we didn't
   * cause. A jump that leaves the player far from the room is the person seeking.
   */
  private detectUserSeek(now: number): boolean {
    const state = this.state;
    if (!state) return false;
    const snap = this.player.snapshot();
    const last = this.lastSample;
    this.lastSample = { time: snap.time, phase: snap.phase, at: now };
    if (!last || now < this.quietUntil || this.pendingSeek || snap.videoId !== state.videoId) return false;

    let jumped = false;
    if (last.phase === 'playing' && snap.phase === 'playing') {
      const predicted = last.time + ((now - last.at) / 1000) * state.rate;
      jumped = Math.abs(snap.time - predicted) > USER_SEEK_JUMP_SECONDS;
    } else if (last.phase === 'paused' && snap.phase === 'paused') {
      jumped = Math.abs(snap.time - last.time) > 0.5;
    }
    if (!jumped) return false;

    const expected = this.expectedNow();
    if (expected !== null && Math.abs(snap.time - expected) <= DRIFT_TOLERANCE_SECONDS) return false;
    if (this.mayControl()) {
      // Hold off corrections until the room confirms, so we don't pull the player back meanwhile.
      this.awaitingUntil = now + AWAIT_CONFIRM_MS;
      this.intent({ type: 'seek', version: state.version, position: Math.max(0, snap.time) });
    } else {
      this.onNotice('Only the host controls playback right now');
      this.reconcile(true);
    }
    return true;
  }

  private reportPhase(phase: PlayerPhase): void {
    const state = this.state;
    if (!state) return;
    if (phase === 'ended') {
      const { duration } = this.player.snapshot();
      if (duration !== null && duration > 0) {
        this.intent({ type: 'reportStatus', version: state.version, status: 'ended', duration });
      }
      return;
    }
    const status = phase === 'buffering' ? 'buffering' : phase === 'ad' ? 'ad' : phase === 'playing' || phase === 'paused' ? 'watching' : null;
    if (status === null || status === this.lastReported) return;
    this.lastReported = status;
    this.intent({ type: 'reportStatus', version: state.version, status });
  }
}
