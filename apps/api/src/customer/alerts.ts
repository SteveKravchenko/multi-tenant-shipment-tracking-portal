import { Router } from 'express';
import { type AppDeps } from '../app';
import {
  alertSettings,
  parseEvent,
  recipientOptions,
  updateAlertSchema,
  updateAlertSetting,
} from '../alerts/settings';
import { customerActor } from '../audit';
import { withTenant } from '../db/tenant';
import { requireCustomerAdmin } from './session';

/** Customer admins turn their account's alerts on or off and choose who receives them. */
export function customerAlertRoutes(_deps: AppDeps): Router {
  const r = Router();
  r.use('/api/alerts', requireCustomerAdmin);

  r.get('/api/alerts', async (req, res) => {
    const accountId = req.tenant!.id;
    const [items, users] = await withTenant(accountId, (tx) =>
      Promise.all([alertSettings(tx, accountId), recipientOptions(tx, accountId)]),
    );
    res.set('Cache-Control', 'no-store');
    res.json({ items, users });
  });

  r.put('/api/alerts/:event', async (req, res) => {
    const event = parseEvent(String(req.params.event));
    const input = updateAlertSchema.parse(req.body);
    const accountId = req.tenant!.id;
    const saved = await withTenant(accountId, (tx) =>
      updateAlertSetting(tx, accountId, event, input, customerActor(req)),
    );
    res.json(saved);
  });

  return r;
}
