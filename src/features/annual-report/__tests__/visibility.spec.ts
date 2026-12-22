import { describe, expect, it } from 'vitest'
import {
  ANNUAL_REPORT_BANNER_DISMISSED_KEY,
  ANNUAL_REPORT_EXPIRES_AT,
  ANNUAL_REPORT_YEAR,
  dismissAnnualReportBanner,
  isAnnualReportBannerDismissed,
  isAnnualReportEntryVisible,
} from '../visibility'

describe('annual-report visibility', () => {
  it('shows entry for superuser during the 2026 campaign window', () => {
    expect(ANNUAL_REPORT_YEAR).toBe(2026)
    expect(isAnnualReportEntryVisible(true, Date.parse('2026-12-22T12:00:00'))).toBe(true)
    expect(isAnnualReportEntryVisible(true, Date.parse('2027-02-28T23:59:58'))).toBe(true)
  })

  it('hides entry automatically once the campaign expires on 2027-03-01', () => {
    expect(isAnnualReportEntryVisible(true, ANNUAL_REPORT_EXPIRES_AT)).toBe(false)
    expect(isAnnualReportEntryVisible(true, Date.parse('2027-03-01T00:00:00'))).toBe(false)
  })

  it('always hides entry for non-superusers regardless of date', () => {
    expect(isAnnualReportEntryVisible(false, Date.parse('2026-12-22T12:00:00'))).toBe(false)
    expect(isAnnualReportEntryVisible(false, Date.parse('2027-01-01T00:00:00'))).toBe(false)
  })

  it('persists dashboard banner dismissal in localStorage', () => {
    expect(isAnnualReportBannerDismissed()).toBe(false)
    dismissAnnualReportBanner()
    expect(localStorage.getItem(ANNUAL_REPORT_BANNER_DISMISSED_KEY)).toBe('1')
    expect(isAnnualReportBannerDismissed()).toBe(true)
  })
})
