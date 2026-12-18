import { createSandboxApp } from './app';

const port = Number(process.env.PORT ?? 4010);
const apiKey = process.env.TMS_SANDBOX_API_KEY ?? 'sandbox-key';
const callsPerMinute = Number(process.env.TMS_SANDBOX_CALLS_PER_MINUTE ?? 60);

createSandboxApp({ apiKey, callsPerMinute }).listen(port, () => {
  console.log(`TMS sandbox listening on http://localhost:${port} (${callsPerMinute} calls/minute)`);
});
