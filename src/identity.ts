// This edition's identity: what its installed Lobby and its run site say.
// The name and colour are the ones setup saves in src/branding.json; replace
// the purpose and tagline with the product's own when it has one.
import type { EditionIdentity } from './base/identity'
import brandingFile from './branding.json'

const branding: {
  name: string
  primaryColor: string
  purpose?: string
  workspaceLabel?: string
  practiceAreaLabel?: string
  inquiryIntro?: string
  inquirySummaryLabel?: string
  inquiryReceipt?: string
} = brandingFile

export const workspaceLabel = branding.workspaceLabel ?? 'Practice workspace'
export const practiceAreaLabel = branding.practiceAreaLabel ?? 'Practice area'
export const inquiryCopy = {
  intro: branding.inquiryIntro ?? 'Share your inquiry with the firm for review.',
  summaryLabel: branding.inquirySummaryLabel ?? 'Matter summary',
  receipt: branding.inquiryReceipt ?? 'The firm received your inquiry for review. No email acknowledgment was sent.',
}

export const identity: EditionIdentity = {
  product: branding.name,
  deployment: branding.name,
  purpose: branding.purpose ?? '{deployment} keeps matters, documents, deadlines and reviewed bill packages together.',
  tagline: 'Every matter, under control. Free, open source practice management for US small law firms.',
  runSite: 'https://run-satchel.com',
  signInPath: '/signin',
  // An installed instance serves the Lobby at /.
  installedHome: 'lobby',
  theme: '/rer-theme.css',
  mark: '/brand/mark.svg',
  fonts: '/fonts/fonts.css',
  accentColor: branding.primaryColor,
}
