import { type SESv2Client } from '@aws-sdk/client-sesv2';
import { describe, expect, it } from 'vitest';
import { formatFromAddress, SesMailer } from './ses-mailer';

describe('formatFromAddress', () => {
  it('quotes a plain display name', () => {
    expect(formatFromAddress('t@mail.example.com', 'Acme Foods shipment tracking')).toBe(
      '"Acme Foods shipment tracking" <t@mail.example.com>',
    );
  });

  it('encodes non-ASCII names and strips characters that could add headers', () => {
    expect(formatFromAddress('t@x.com', 'Café Olé')).toBe(
      `=?UTF-8?B?${Buffer.from('Café Olé').toString('base64')}?= <t@x.com>`,
    );
    expect(formatFromAddress('t@x.com', 'Evil"\r\nBcc: a@b.c')).toBe('"EvilBcc: a@b.c" <t@x.com>');
    expect(formatFromAddress('t@x.com', '')).toBe('t@x.com');
  });
});

describe('SesMailer', () => {
  it('sends a simple HTML and text email', async () => {
    const commands: unknown[] = [];
    const client = { send: async (c: { input: unknown }) => commands.push(c.input) };
    const mailer = new SesMailer(
      't@mail.example.com',
      'us-east-2',
      client as unknown as SESv2Client,
    );
    await mailer.send({
      to: ['dock@acme.example'],
      subject: 'Delivered: load 1',
      html: '<p>hi</p>',
      text: 'hi',
      fromName: 'Acme Foods',
      tags: { event: 'DELIVERED', account: 'acme.foods' },
    });
    expect(commands).toEqual([
      {
        FromEmailAddress: '"Acme Foods" <t@mail.example.com>',
        Destination: { ToAddresses: ['dock@acme.example'] },
        Content: {
          Simple: {
            Subject: { Data: 'Delivered: load 1', Charset: 'UTF-8' },
            Body: {
              Html: { Data: '<p>hi</p>', Charset: 'UTF-8' },
              Text: { Data: 'hi', Charset: 'UTF-8' },
            },
          },
        },
        EmailTags: [
          { Name: 'event', Value: 'DELIVERED' },
          { Name: 'account', Value: 'acme_foods' },
        ],
      },
    ]);
  });
});
