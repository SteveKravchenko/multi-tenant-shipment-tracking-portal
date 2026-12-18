import { type Config } from '../config';
import { type Logger } from '../logger';
import { LogMailer, type Mailer } from './mailer';
import { SesMailer } from './ses-mailer';

export function createMailer(config: Config, logger: Logger): Mailer {
  if (config.mail.driver === 'ses') return new SesMailer(config.mail.from, config.awsRegion);
  return new LogMailer((obj, msg) => logger.info(obj, msg));
}
