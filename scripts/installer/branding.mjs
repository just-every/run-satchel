import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {accentInk, configureBranding} from '../../src/modules/operator-auth/branding.mjs';

export const readBranding = async root => JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8'));

export async function writeBranding(root, branding) {
 const {name, primaryColor, purpose, workspaceLabel, source, practiceAreaLabel, inquiryIntro, inquirySummaryLabel, inquiryReceipt} = branding;
 if (typeof primaryColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(primaryColor)) {
  throw new Error('Supply a primaryColor in #rrggbb format.');
 }
 let productName;
 try {
  if (name === undefined) throw new Error();
  ({productName} = configureBranding({productName: name, accentColor: primaryColor}));
 } catch {
  throw new Error('Supply an application name of 1–80 characters, without control characters.');
 }
 if (purpose !== undefined && (typeof purpose !== 'string' || purpose.length > 240 || !purpose.includes('{deployment}'))) {
  throw new Error('The lobby purpose must include {deployment} and fit in 240 characters.');
 }
 if (workspaceLabel !== undefined && (typeof workspaceLabel !== 'string' || !workspaceLabel.trim() || workspaceLabel.length > 80)) {
  throw new Error('The workspace label must be 1–80 characters.');
 }
 const themePath = join(root, 'public/rer-theme.css');
 const theme = await readFile(themePath, 'utf8');
 const colors = {'--rer-accent': primaryColor.toLowerCase(), '--rer-accent-text': accentInk(primaryColor).slice(0, 4)};
 let updatedTheme = theme;
 for (const [token, color] of Object.entries(colors)) {
  const existing = new RegExp(`${token}\\s*:[^;]+;`, 'g');
  const declaration = `${token}:${color};`;
  updatedTheme = existing.test(updatedTheme)
   ? updatedTheme.replace(existing, declaration)
   : updatedTheme.replace(/:root\s*\{/, block => `${block}\n ${declaration}`);
 }
 await writeFile(themePath, updatedTheme);
 await writeFile(join(root, 'src/branding.json'), JSON.stringify({name: productName, primaryColor, purpose, workspaceLabel, practiceAreaLabel, inquiryIntro, inquirySummaryLabel, inquiryReceipt, source}, null, 2) + '\n');
}
