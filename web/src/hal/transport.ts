// Byte transport to the logger: the UART byte stream behind the USB device, for both protocol
// lines (the Modbus line's 1-byte HID reports, the XML line's FT260 bridge). Mirrors
// TermioLog.Hal/Transport/IByteTransport.cs, but async: the browser has no blocking reads.

export interface ByteTransport {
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
