// The server's clock, as seen from this device. Trips carry the server's
// start and arrival times, so the scene must draw them on the server's clock
// for a walk to last exactly as long as its event says.

export class Clock {
  private offset = 0;
  private bestRtt = Infinity;
  private samples = 0;

  /** Record one reply: the server's time, and when the request left and came back (Date.now()). */
  sample(serverIso: string, sentAt: number, receivedAt: number): void {
    const server = Date.parse(serverIso);
    if (!Number.isFinite(server)) return;
    const rtt = Math.max(0, receivedAt - sentAt);
    // A slow round trip says little about the offset, so only quick ones count.
    if (this.samples > 0 && rtt > this.bestRtt * 1.5 + 30) return;
    this.bestRtt = Math.min(this.bestRtt, rtt);
    this.offset = server - (sentAt + receivedAt) / 2;
    this.samples++;
  }

  /** Milliseconds this device is behind the server (negative if ahead). */
  skew(): number { return this.offset; }

  now(): number { return Date.now() + this.offset; }
}
