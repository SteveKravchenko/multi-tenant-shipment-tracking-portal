import { ALERT_EVENT_LABELS, formatDateTime } from '@portal/shared';
import { type AlertEvent, type Shipment } from '../generated/prisma/client';
import { type EmailMessage } from '../mail/mailer';
import { type EmailBrand, type EmailContent, renderEmail } from '../mail/templates';

export type AlertShipment = Pick<
  Shipment,
  | 'id'
  | 'loadNumber'
  | 'poNumber'
  | 'bolNumber'
  | 'customerReference'
  | 'originName'
  | 'originCity'
  | 'originState'
  | 'destinationName'
  | 'destinationCity'
  | 'destinationState'
  | 'deliveryAppointmentStart'
  | 'pickedUpAt'
  | 'deliveredAt'
  | 'eta'
  | 'lastLocationCity'
  | 'lastLocationState'
  | 'lastLocationAt'
>;

export interface AlertRecipient {
  email: string;
  /** True for a user of the account, false for an outside address. */
  isUser: boolean;
}

export interface AlertEmailInput {
  event: AlertEvent;
  shipment: AlertShipment;
  brand: EmailBrand;
  accountSlug: string;
  timeZone: string;
  recipient: AlertRecipient;
  /** Delivered emails only: link that downloads the proof of delivery. */
  pod?: { url: string; days: number };
}

const place = (city: string, state: string) => `${city}, ${state}`;

function stop(name: string | null, city: string, state: string): string {
  return name ? `${name}, ${place(city, state)}` : place(city, state);
}

/**
 * One alert email for one recipient. Every link points at the account's own subdomain, and
 * every time is shown in the account's time zone.
 */
export function alertEmail(input: AlertEmailInput): EmailMessage {
  const { event, shipment: s, brand, timeZone, recipient } = input;
  const at = (d: Date | null) => (d ? formatDateTime(d, timeZone) : null);
  const from = place(s.originCity, s.originState);
  const to = place(s.destinationCity, s.destinationState);
  const trackUrl = `${brand.portalUrl}/shipments/${s.id}`;
  const label = ALERT_EVENT_LABELS[event];

  const facts: Array<[string, string | null]> = [
    ['Load', s.loadNumber],
    ['PO', s.poNumber],
    ['BOL', s.bolNumber],
    ['Reference', s.customerReference],
    ['From', stop(s.originName, s.originCity, s.originState)],
    ['To', stop(s.destinationName, s.destinationCity, s.destinationState)],
  ];

  let content: Omit<EmailContent, 'facts' | 'footerNote'>;
  let subjectPrefix: string;
  switch (event) {
    case 'PICKED_UP':
      subjectPrefix = 'Picked up';
      facts.push(
        ['Picked up', at(s.pickedUpAt)],
        ['Delivery appointment', at(s.deliveryAppointmentStart)],
        ['Estimated arrival', at(s.eta)],
      );
      content = {
        heading: `Load ${s.loadNumber} was picked up`,
        paragraphs: [
          s.pickedUpAt
            ? `Your shipment from ${from} to ${to} was picked up on ${at(s.pickedUpAt)}.`
            : `Your shipment from ${from} to ${to} was picked up.`,
        ],
        button: { label: 'Track this shipment', url: trackUrl },
      };
      break;
    case 'LATE': {
      subjectPrefix = 'Running late';
      const appointment = at(s.deliveryAppointmentStart);
      const eta = at(s.eta);
      const last =
        s.lastLocationCity && s.lastLocationState
          ? `${place(s.lastLocationCity, s.lastLocationState)}${s.lastLocationAt ? ` (${at(s.lastLocationAt)})` : ''}`
          : null;
      facts.push(
        ['Delivery appointment', appointment],
        ['Estimated arrival', eta],
        ['Last location', last],
      );
      content = {
        heading: `Load ${s.loadNumber} is running late`,
        paragraphs: [
          `Your shipment from ${from} to ${to} is likely to miss its delivery appointment${appointment ? ` (${appointment})` : ''}.`,
          `${eta ? `The current estimated arrival is ${eta}. ` : ''}We are working with the carrier and will keep the tracking page up to date.`,
        ],
        button: { label: 'Track this shipment', url: trackUrl },
      };
      break;
    }
    case 'DELIVERED':
      subjectPrefix = 'Delivered';
      facts.push(['Delivered', at(s.deliveredAt)]);
      content = {
        heading: `Load ${s.loadNumber} was delivered`,
        paragraphs: [
          s.deliveredAt
            ? `Your shipment from ${from} to ${to} was delivered on ${at(s.deliveredAt)}.`
            : `Your shipment from ${from} to ${to} was delivered.`,
          ...(input.pod
            ? [
                `Use the button below to download the proof of delivery (POD). If the carrier has not sent it yet, try again later. The link works for ${input.pod.days} days.`,
              ]
            : []),
        ],
        button: input.pod
          ? { label: 'Download proof of delivery', url: input.pod.url }
          : { label: 'Track this shipment', url: trackUrl },
        links: input.pod ? [{ label: 'Track this shipment', url: trackUrl }] : undefined,
      };
      break;
  }

  const footerNote = recipient.isUser
    ? `You receive this email because you are on the ${label} alert list for ${brand.accountName}. An admin of your account can change who receives alerts on the Alerts page of the portal.`
    : `This address is on the ${label} alert list for ${brand.accountName}. To stop these emails, ask your contact at ${brand.accountName} to remove it.`;

  const { html, text } = renderEmail(brand, {
    ...content,
    preheader: `${content.heading}: ${from} to ${to}`,
    facts: facts.filter((f): f is [string, string] => Boolean(f[1])),
    footerNote,
  });

  return {
    to: [recipient.email],
    subject: `${subjectPrefix}: load ${s.loadNumber}, ${from} to ${to}`,
    html,
    text,
    fromName: `${brand.accountName} shipment tracking`,
    tags: { type: 'alert', event, account: input.accountSlug },
  };
}
