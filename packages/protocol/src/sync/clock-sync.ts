// Schedules clock-sync pings and keeps this browser's best estimate of the server clock.
import { bestEstimate, type ClockEstimate, type ClockSample } from '../clock';

export const CLOCK_PINGS_PER_ROUND = 5;
/** Gap between the pings of one round, so they don't queue behind each other. */
export const CLOCK_PING_SPACING_MS = 150;
export const CLOCK_ROUND_INTERVAL_MS = 30_000;
/** A new round replaces the old estimate unless its best round trip is this many times worse. */
const WORSE_RTT_FACTOR = 2;
/** ...but an estimate older than this is replaced regardless, because clocks drift. */
const MAX_ESTIMATE_AGE_MS = 120_000;

export class ClockSync {
  private estimate: (ClockEstimate & { at: number }) | null = null;
  private round: ClockSample[] = [];
  private outstanding = new Set<number>();
  private pingsLeft = 0;
  private nextPingAt = 0;
  private nextRoundAt = 0;

  /** Starts a round now: call on joining and after reconnecting. */
  start(now: number): void {
    this.round = [];
    this.outstanding.clear();
    this.pingsLeft = CLOCK_PINGS_PER_ROUND;
    this.nextPingAt = now;
    this.nextRoundAt = now + CLOCK_ROUND_INTERVAL_MS;
  }

  /** Returns the client time to put in a ping if one is due now, otherwise null. Call often. */
  due(now: number): number | null {
    if (this.pingsLeft === 0 && this.nextRoundAt > 0 && now >= this.nextRoundAt) this.start(now);
    if (this.pingsLeft === 0 || now < this.nextPingAt) return null;
    this.pingsLeft--;
    this.nextPingAt = now + CLOCK_PING_SPACING_MS;
    this.outstanding.add(now);
    return now;
  }

  /** Records a pong. Pongs for pings this round didn't send are ignored. */
  onPong(clientTime: number, serverTime: number, receivedAt: number): void {
    if (!this.outstanding.delete(clientTime)) return;
    this.round.push({ sent: clientTime, serverTime, received: receivedAt });
    const best = bestEstimate(this.round);
    if (!best) return;
    const current = this.estimate;
    const keepOld =
      current !== null &&
      best.rtt > current.rtt * WORSE_RTT_FACTOR &&
      receivedAt - current.at < MAX_ESTIMATE_AGE_MS &&
      this.round.length < CLOCK_PINGS_PER_ROUND;
    if (!keepOld) this.estimate = { ...best, at: receivedAt };
  }

  /** Milliseconds to add to this browser's clock to get the server's, or null before the first pong. */
  get offset(): number | null {
    return this.estimate?.offset ?? null;
  }

  get rtt(): number | null {
    return this.estimate?.rtt ?? null;
  }
}
