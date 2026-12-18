import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { type EmailMessage, type Mailer } from './mailer';

/**
 * "Acme Foods shipment tracking" <tracking@mail.example.com>. Display names with non-ASCII
 * characters are MIME-encoded, as SES requires; quotes and line breaks are removed so a name
 * can never add a header.
 */
export function formatFromAddress(address: string, name?: string): string {
  const clean = (name ?? '').replace(/[\r\n"\\<>]/g, '').trim();
  if (!clean) return address;
  const display = /^[\x20-\x7e]*$/.test(clean)
    ? `"${clean}"`
    : `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
  return `${display} <${address}>`;
}

/** SES tag values allow letters, digits, underscore and hyphen only. */
function tagValue(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256) || '_';
}

/** Sends through Amazon SES (v2 API). The instance role grants ses:SendEmail on the domain. */
export class SesMailer implements Mailer {
  private readonly ses: SESv2Client;

  constructor(
    private readonly from: string,
    region: string,
    client?: SESv2Client,
  ) {
    this.ses = client ?? new SESv2Client({ region });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.ses.send(
      new SendEmailCommand({
        FromEmailAddress: formatFromAddress(this.from, message.fromName),
        Destination: { ToAddresses: message.to },
        Content: {
          Simple: {
            Subject: { Data: message.subject, Charset: 'UTF-8' },
            Body: {
              Html: { Data: message.html, Charset: 'UTF-8' },
              Text: { Data: message.text, Charset: 'UTF-8' },
            },
          },
        },
        EmailTags: Object.entries(message.tags ?? {}).map(([k, v]) => ({
          Name: tagValue(k),
          Value: tagValue(v),
        })),
      }),
    );
  }
}
