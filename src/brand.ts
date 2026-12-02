import branding from './branding.json'

export const brand = branding as typeof branding & {
  purpose?: string
  workspaceLabel?: string
  practiceAreaLabel?: string
  inquiryIntro?: string
  inquirySummaryLabel?: string
  inquiryReceipt?: string
}
