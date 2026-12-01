import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {writeBranding} from './installer/branding.mjs';

const [profile] = process.argv.slice(2);
if (!profile || process.argv.length !== 3) {
 console.error('Usage: node scripts/brand.mjs <branding.json>');
 process.exitCode = 2;
} else {
 try {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const content = await readFile(profile, 'utf8');
  let branding;
  try { branding = JSON.parse(content); } catch { throw new Error('The branding profile must be valid JSON.'); }
  await writeBranding(root, {...branding, source: 'profile'});
  console.log('Branding saved. Run rer dev to start the branded workspace.');
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
