import { readConfig } from './config.ts';
import { startServer } from './server.ts';

const server = await startServer(readConfig());

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
