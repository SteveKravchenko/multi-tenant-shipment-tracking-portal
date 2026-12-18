export interface EmailMessage {
  to: string[];
  subject: string;
  html: string;
  text: string;
  /** Shown as the sender name, e.g. "Acme Foods shipment tracking". */
  fromName?: string;
  tags?: Record<string, string>;
}

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

/** Keeps messages in memory. Used by tests and by local development. */
export class MemoryMailer implements Mailer {
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }

  to(address: string): EmailMessage[] {
    return this.sent.filter((m) => m.to.includes(address));
  }

  clear(): void {
    this.sent.length = 0;
  }
}

/** Prints messages to the log instead of sending them (development). */
export class LogMailer implements Mailer {
  constructor(private readonly log: (msg: object, text: string) => void) {}

  async send(message: EmailMessage): Promise<void> {
    this.log({ to: message.to, subject: message.subject }, `email (not sent):\n${message.text}`);
  }
}
