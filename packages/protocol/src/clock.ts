// Clock sync between a browser and the room server, NTP-style.
// Each sample: the client sends at `sent`, the server stamps `serverTime`, the client receives at `received`.

export interface ClockSample {
  sent: number;
  serverTime: number;
  received: number;
}

export interface ClockEstimate {
  /** Add to the client's Date.now() to get the server's time, in ms. */
  offset: number;
  /** Round trip of the sample the estimate came from, in ms. */
  rtt: number;
}

/** Offset and round trip for one sample. Assumes the network delay is the same both ways. */
export function sampleEstimate(sample: ClockSample): ClockEstimate {
  const rtt = Math.max(0, sample.received - sample.sent);
  return { offset: sample.serverTime - (sample.sent + rtt / 2), rtt };
}

/**
 * Best estimate from several samples: the one with the shortest round trip, because
 * its one-way delay is the least uncertain. Returns null when there are no valid samples.
 */
export function bestEstimate(samples: readonly ClockSample[]): ClockEstimate | null {
  let best: ClockEstimate | null = null;
  for (const s of samples) {
    if (![s.sent, s.serverTime, s.received].every(Number.isFinite) || s.received < s.sent) continue;
    const e = sampleEstimate(s);
    if (!best || e.rtt < best.rtt) best = e;
  }
  return best;
}
