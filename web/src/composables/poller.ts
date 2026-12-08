/**
 * Runs a refresh on a timer. Skips a round while it may not run (not connected, or the logger
 * busy with e.g. a download) or the previous round is still running, instead of queueing behind
 * it.
 */
export class Poller {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(
    private readonly fn: () => Promise<void>,
    /** False skips the round. */
    private readonly mayRun: () => boolean,
    /** A round failed. */
    private readonly onError: (e: unknown) => void,
  ) {}

  get isRunning() {
    return this.timer !== undefined;
  }

  start(ms: number) {
    this.stop();
    this.timer = setInterval(() => void this.tick(), ms);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick() {
    if (this.running || !this.mayRun()) return;
    this.running = true;
    try {
      await this.fn();
    } catch (e) {
      this.onError(e);
    } finally {
      this.running = false;
    }
  }
}
