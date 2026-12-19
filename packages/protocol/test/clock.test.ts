import { describe, expect, it } from 'vitest';
import { bestEstimate, sampleEstimate } from '../src/clock';

describe('clock sync', () => {
  it('computes offset assuming a symmetric delay', () => {
    // Server clock is 5000 ms ahead; 100 ms each way.
    expect(sampleEstimate({ sent: 1000, serverTime: 6100, received: 1200 })).toEqual({ offset: 5000, rtt: 200 });
  });

  it('picks the sample with the shortest round trip', () => {
    const best = bestEstimate([
      { sent: 0, serverTime: 5400, received: 600 }, // rtt 600, skewed
      { sent: 1000, serverTime: 6030, received: 1060 }, // rtt 60
      { sent: 2000, serverTime: 7200, received: 2300 }, // rtt 300
    ]);
    expect(best).toEqual({ offset: 5000, rtt: 60 });
  });

  it('ignores impossible samples and returns null with none left', () => {
    expect(bestEstimate([{ sent: 100, serverTime: 1, received: 50 }])).toBeNull();
    expect(bestEstimate([{ sent: Number.NaN, serverTime: 1, received: 50 }])).toBeNull();
    expect(bestEstimate([])).toBeNull();
  });

  it('stays within half the round trip of the true offset when delays are uneven', () => {
    // True offset 5000; 20 ms out, 80 ms back.
    const e = sampleEstimate({ sent: 1000, serverTime: 6020, received: 1100 });
    expect(Math.abs(e.offset - 5000)).toBeLessThanOrEqual(e.rtt / 2);
  });
});
