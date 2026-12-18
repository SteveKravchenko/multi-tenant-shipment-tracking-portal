import { Router } from 'express';
import { type AppDeps } from '../app';
import {
  alertSettings,
  parseEvent,
  recipientOptions,
  updateAlertSchema,
  updateAlertSetting,
} from '../alerts/settings';
import { staffActor } from '../audit';
import { findAccount } from './accounts';

/** Staff can see and change any account's alerts, for example while setting a customer up. */
export function adminAlertRoutes(deps: AppDeps): Router {
  const { db } = deps;
  const r = Router();

  r.get('/api/accounts/:id/alerts', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const [items, users] = await Promise.all([
      alertSettings(db, account.id),
      recipientOptions(db, account.id),
    ]);
    res.json({ items, users });
  });

  r.put('/api/accounts/:id/alerts/:event', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const event = parseEvent(String(req.params.event));
    const input = updateAlertSchema.parse(req.body);
    const saved = await db.$transaction((tx) =>
      updateAlertSetting(tx, account.id, event, input, staffActor(req)),
    );
    res.json(saved);
  });

  return r;
}
