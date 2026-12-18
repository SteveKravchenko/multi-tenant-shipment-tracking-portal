import { TEST_DB_NAME, databaseUrl } from './db-url';

process.env.DATABASE_URL = databaseUrl(TEST_DB_NAME);
process.env.NODE_ENV = 'test';
