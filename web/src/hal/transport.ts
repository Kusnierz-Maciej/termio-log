// Byte transport to the logger. Mirrors TermioLog.Hal/Transport/IHidTransport.cs, but async:
// the browser has no blocking reads.

export interface HidTransport {
  readonly isOpen: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  /** Write every byte of the frame. */
  write(frame: Uint8Array): Promise<void>;
  /** Read one byte, waiting up to timeoutMs. Resolves -1 on timeout. */
  readByte(timeoutMs: number): Promise<number>;
  /** Discard buffered input. */
  purge(): void;
}
