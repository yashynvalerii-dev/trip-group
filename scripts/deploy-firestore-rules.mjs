// Publish firestore.rules through the Firebase Rules API (needs only "Firebase Rules Admin").
// firebase-tools would also require serviceusage permissions, so we call the API directly.
import { readFileSync } from 'node:fs';
import { JWT } from 'google-auth-library';
const PROJECT = 'tripgroup';
const key = JSON.parse(process.env.SA_JSON);
const client = new JWT({ email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const { token } = await client.getAccessToken();
const api = async (method, path, body) => {
  const r = await fetch(`https://firebaserules.googleapis.com/v1/${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 500)}`);
  return JSON.parse(text);
};
const ruleset = await api('POST', `projects/${PROJECT}/rulesets`,
  { source: { files: [{ name: 'firestore.rules', content: readFileSync('firestore.rules', 'utf8') }] } });
const name = `projects/${PROJECT}/releases/cloud.firestore`;
await api('PATCH', name, { release: { name, rulesetName: ruleset.name } });
console.log('Firestore rules published:', ruleset.name.split('/').pop());
