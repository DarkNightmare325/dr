import { loadConfig } from '../src/config.mjs';

const { host, port, database, user } = loadConfig().postgres;
process.stdout.write(JSON.stringify({ host, port, database, user }));
