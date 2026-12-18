import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ErrorMessage } from '../components/ErrorMessage';
import { StatusBadge } from '../components/StatusBadge';
import { api, ApiError } from '../lib/api';
import { useBranding } from '../lib/branding';
import { dateTime, place } from '../lib/format';
import { type DocumentItem, type ShipmentDetail } from '../lib/types';

function Appointment({ start, end, tz }: { start: string | null; end: string | null; tz: string }) {
  if (!start) return <>Not scheduled</>;
  return (
    <>
      {dateTime(start, tz)}
      {end && end !== start ? ` – ${dateTime(end, tz).split(', ').slice(-1)[0]}` : ''}
    </>
  );
}

export function ShipmentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { timeZone: tz } = useBranding();
  const shipment = useQuery({
    queryKey: ['shipment', id],
    queryFn: () => api<ShipmentDetail>(`/api/shipments/${encodeURIComponent(id ?? '')}`),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });
  const shipmentId = shipment.data?.id;
  const documents = useQuery({
    queryKey: ['shipment', shipmentId, 'documents'],
    queryFn: () => api<{ items: DocumentItem[] }>(`/api/shipments/${shipmentId}/documents`),
    enabled: Boolean(shipmentId),
    retry: false,
  });

  // A legacy link (/shipments/<load number>) moves to the shipment's own address.
  useEffect(() => {
    if (shipmentId && id !== shipmentId) {
      queryClient.setQueryData(['shipment', shipmentId], shipment.data);
      navigate(`/shipments/${shipmentId}${location.search}`, { replace: true });
    }
  }, [shipmentId, id, location.search, navigate, queryClient, shipment.data]);

  if (shipment.error instanceof ApiError && shipment.error.status === 404) {
    return (
      <section>
        <h1>Shipment not found</h1>
        <p>
          It may have been entered incorrectly. <Link to="/">Back to shipments</Link>
        </p>
      </section>
    );
  }
  if (shipment.error) return <ErrorMessage error={shipment.error} />;
  const s = shipment.data;
  if (!s) return <div className="page-loading" aria-busy="true" />;

  const delivered = s.status === 'DELIVERED';
  return (
    <section>
      <p>
        <Link to="/">← All shipments</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>Load {s.loadNumber}</h1>
          <p className="muted">
            {[
              s.poNumber && `PO ${s.poNumber}`,
              s.bolNumber && `BOL ${s.bolNumber}`,
              s.customerReference,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <StatusBadge status={s.status} isLate={s.isLate} />
      </div>

      <div className="summary-grid">
        <div className="card">
          <h2>{delivered ? 'Delivered' : 'ETA'}</h2>
          <p className="big">
            {delivered
              ? dateTime(s.deliveredAt, tz)
              : s.status === 'CANCELLED'
                ? '—'
                : dateTime(s.eta, tz)}
          </p>
          {s.lastLocation && !delivered && (
            <p className="muted">
              Last seen near {s.lastLocation.city}, {s.lastLocation.state} at{' '}
              {dateTime(s.lastLocation.at, tz)}
            </p>
          )}
        </div>
        <div className="card">
          <h2>Pickup</h2>
          <p>
            <strong>{s.origin.name ?? place(s.origin)}</strong>
            <br />
            {place(s.origin)} {s.origin.postalCode}
          </p>
          <p className="muted">
            Appointment:{' '}
            <Appointment start={s.pickupAppointmentStart} end={s.pickupAppointmentEnd} tz={tz} />
          </p>
          {s.pickedUpAt && <p className="muted">Picked up {dateTime(s.pickedUpAt, tz)}</p>}
        </div>
        <div className="card">
          <h2>Delivery</h2>
          <p>
            <strong>{s.destination.name ?? place(s.destination)}</strong>
            <br />
            {place(s.destination)} {s.destination.postalCode}
          </p>
          <p className="muted">
            Appointment:{' '}
            <Appointment
              start={s.deliveryAppointmentStart}
              end={s.deliveryAppointmentEnd}
              tz={tz}
            />
          </p>
        </div>
      </div>

      <div className="detail-grid">
        <div className="card">
          <h2>Status timeline</h2>
          {s.timeline.length === 0 ? (
            <p className="muted">No updates yet.</p>
          ) : (
            <ol className="timeline">
              {[...s.timeline].reverse().map((e) => (
                <li key={e.id}>
                  <div className="timeline-what">{e.description}</div>
                  <div className="muted small">
                    {dateTime(e.occurredAt, tz)}
                    {e.city ? ` · ${e.city}, ${e.state}` : ''}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="card">
          <h2>Documents</h2>
          {documents.isLoading && <p aria-busy="true">Loading documents…</p>}
          <ErrorMessage error={documents.error} />
          {documents.data && documents.data.items.length === 0 && (
            <p className="muted">No documents yet.</p>
          )}
          <ul className="documents">
            {documents.data?.items.map((d) => (
              <li key={d.id}>
                <a href={`/api/shipments/${s.id}/documents/${encodeURIComponent(d.id)}`} download>
                  {d.label}
                </a>
                <span className="muted small"> {d.fileName}</span>
              </li>
            ))}
          </ul>
          <h2 className="spaced">Details</h2>
          <dl className="facts">
            {s.equipmentType && (
              <>
                <dt>Equipment</dt>
                <dd>{s.equipmentType}</dd>
              </>
            )}
            {s.weightLbs !== null && (
              <>
                <dt>Weight</dt>
                <dd>{s.weightLbs.toLocaleString('en-US')} lb</dd>
              </>
            )}
            {s.pieces !== null && (
              <>
                <dt>Pieces</dt>
                <dd>{s.pieces}</dd>
              </>
            )}
            <dt>Last update</dt>
            <dd>{dateTime(s.updatedAt, tz)}</dd>
          </dl>
        </div>
      </div>
    </section>
  );
}
