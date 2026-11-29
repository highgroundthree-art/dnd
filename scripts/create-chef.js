// Creates a chef account and prints a temporary password once.
// Usage: npm run create-chef -- --name "Lisa" --email lisa@example.com [--slug lisa]
import { randomBytes } from 'node:crypto';
import { createApp } from '../server.js';
import { createChef } from '../chefs.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map(part => {
  const [key, ...rest] = part.trim().split(' ');
  return [key, rest.join(' ').replace(/^"|"$/g, '')];
}));
if (!args.name || !args.email) {
  console.error('Usage: npm run create-chef -- --name "Lisa" --email lisa@example.com [--slug lisa]');
  process.exit(1);
}
const password = args.password || randomBytes(9).toString('base64url');
const app = await createApp({ mailer: { config: {}, async send() {} } });
const result = createChef(app.db, { name: args.name, email: args.email, slug: args.slug, password });
app.db.close();
if (result.error) { console.error(result.error); process.exit(1); }
console.log(`Created ${result.chef.name}.`);
console.log(`Booking page: /c/${result.chef.slug}`);
console.log(`Desk sign-in: ${result.chef.email}`);
if (!args.password) console.log(`Temporary password (shown once): ${password}`);
