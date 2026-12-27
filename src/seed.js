import { loadConfig } from './config.js';
import { openStore } from './db.js';
import { cleanHunt, publishProblems } from './huntSchema.js';
import { sampleHunt } from './sample.js';

const store = openStore(loadConfig().databasePath);
const { hunt, errors } = cleanHunt(sampleHunt());
const problems = [...errors, ...publishProblems(hunt)];
if (problems.length) throw new Error(problems.join('\n'));
if (store.listHunts().some((r) => r.hunt.title === hunt.title)) {
  console.log('Sample hunt already exists; left unchanged.');
} else {
  const id = store.createHunt(hunt);
  store.setStatus(id, 'published');
  console.log(`Seeded and published "${hunt.title}".`);
}
store.close();
