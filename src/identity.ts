// This edition's identity: what its installed Lobby and its run site say.
// Local installations can set their lobby purpose in src/branding.json.
import type { EditionIdentity } from './base/identity'
import { brand } from './brand'

export const workspaceLabel = brand.workspaceLabel ?? 'Practice workspace'
export const practiceAreaLabel = brand.practiceAreaLabel ?? 'Practice area'
export const inquiryCopy = {
  intro: brand.inquiryIntro ?? 'Share your inquiry with the firm for review.',
  summaryLabel: brand.inquirySummaryLabel ?? 'Matter summary',
  receipt: brand.inquiryReceipt ?? 'The firm received your inquiry for review. No email acknowledgment was sent.',
}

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
