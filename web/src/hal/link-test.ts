// Read-only communication check. Mirrors TermioLog.Hal/Diagnostics/LinkTest.cs: register reads of
// two reply sizes, one attempt each (no retries, so problems are not hidden), counting the bytes
// that come back.

import { ModbusClient, ModbusError, type ModbusOptions } from './modbus';
import type { ByteTransport } from './transport';

export type ExchangeOutcome = 'ok' | 'noReply' | 'incomplete';
export type LinkVerdict = 'ok' | 'noReply' | 'losesBytes' | 'unreliable';

export interface LinkTestAttempt {
  outcome: ExchangeOutcome;
  bytesReceived: number;
  elapsedMs: number;
}

export interface LinkTestStep {
  registers: number;
  expectedBytes: number;
  attempts: LinkTestAttempt[];
}

/** 1 register (7-byte reply) and the 29-register connect block (63 bytes). */
export const RegisterCounts = [1, 29];

/** No retries; a shorter end-of-reply gap, so a failing link is reported in seconds. */
export const LinkTestOptions: Partial<ModbusOptions> = { maxRetries: 0, interByteTimeoutMs: 300 };

export async function runLinkTest(
  transport: ByteTransport,
  rounds = 10,
  onAttempt?: (done: number, total: number) => void,
): Promise<LinkTestStep[]> {
  if (rounds < 1) throw new RangeError('rounds must be at least 1');
  const counting = new CountingTransport(transport);
  const modbus = new ModbusClient(counting, LinkTestOptions);
  const steps: LinkTestStep[] = [];
  let done = 0;
  for (const registers of RegisterCounts) {
    const attempts: LinkTestAttempt[] = [];
    for (let i = 0; i < rounds; i++) {
      const t0 = performance.now();
      let outcome: ExchangeOutcome;
      try {
        await modbus.readHoldingRegisters(0, registers);
        outcome = 'ok';
      } catch (e) {
        if (!(e instanceof ModbusError)) throw e;
        outcome = counting.bytesRead === 0 ? 'noReply' : 'incomplete';
      }
      attempts.push({ outcome, bytesReceived: counting.bytesRead, elapsedMs: performance.now() - t0 });
      onAttempt?.(++done, rounds * RegisterCounts.length);
    }
    steps.push({ registers, expectedBytes: 5 + 2 * registers, attempts });
  }
  return steps;
}

export function linkVerdict(steps: LinkTestStep[]): LinkVerdict {
  const all = steps.flatMap((s) => s.attempts);
  if (all.every((a) => a.outcome === 'ok')) return 'ok';
  if (all.every((a) => a.outcome === 'noReply')) return 'noReply';
  const longest = steps.reduce((a, b) => (b.expectedBytes > a.expectedBytes ? b : a));
  return longest.attempts.some((a) => a.outcome === 'incomplete' && a.bytesReceived > 0) ? 'losesBytes' : 'unreliable';
}

/** Counts bytes read since the last purge (the client purges before each request). */
class CountingTransport implements ByteTransport {
  bytesRead = 0;
  constructor(private readonly inner: ByteTransport) {}
  get isOpen() {
    return this.inner.isOpen;
  }
  open() {
    return this.inner.open();
  }
  close() {
    return this.inner.close();
  }
  write(frame: Uint8Array) {
    return this.inner.write(frame);
  }
  purge() {
    this.bytesRead = 0;
    this.inner.purge();
  }
  async readByte(timeoutMs: number) {
    const b = await this.inner.readByte(timeoutMs);
    if (b >= 0) this.bytesRead++;
    return b;
  }
}
