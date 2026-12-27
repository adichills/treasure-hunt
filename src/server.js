import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openStore } from './db.js';

const config = loadConfig();
const store = openStore(config.databasePath);
createApp({ store, config }).listen(config.port, config.host, () => {
  const url = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  console.log(`Treasure hunt running at ${url}\nOrganizer screen: ${url}/admin`);
  console.log(config.adminKeyFromEnv ? 'Organizer key: from ADMIN_KEY' : 'Organizer key: see data/admin-key');
  if (config.allowSimulated) console.log('Location simulation is ON. Do not use this for a real event.');
});
