// What the shell needs from each page (one <section> in index.html, one module in ui/).

export interface Page {
  readonly id: string;
  readonly title: string;
  /** Bootstrap Icons name, e.g. "speedometer2". */
  readonly icon: string;
  /** Usable without a working connection, once a logger or Demo was chosen (link test, CSV). */
  readonly worksDisconnected?: boolean;
  /** Read what the page shows from the logger. Called when shown and after reconnecting. */
  load(): Promise<void>;
  /** Called on every tick of the refresh interval (top bar) while shown and connected. */
  refresh?(): Promise<void>;
  shown?(): void;
  hidden?(): void;
  /** Edits not yet written to the logger. */
  isDirty?(): boolean;
  /** Drop the edits: show what was read from the logger again. */
  revert?(): void;
}
