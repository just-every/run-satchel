// This edition's identity: what its installed Lobby and its run site say.
// Local installations can set their lobby purpose in src/branding.json.
import type { EditionIdentity } from './base/identity'
import { brand } from './brand'

export const identity: EditionIdentity = {
  product: brand.name,
  deployment: brand.name,
  purpose: brand.purpose ?? '{deployment} keeps matters, documents, deadlines and reviewed bill packages together.',
  tagline: 'Every matter, under control. Free, open source practice management for US small law firms.',
  runSite: 'https://run-satchel.com',
  signInPath: '/signin',
  // An installed instance serves the Lobby at /.
  installedHome: 'lobby',
  theme: '/rer-theme.css',
  mark: '/brand/mark.svg',
  fonts: '/fonts/fonts.css',
  accentColor: brand.primaryColor,
}
