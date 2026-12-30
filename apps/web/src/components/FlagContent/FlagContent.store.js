export const MODULE_NAME = 'FlagContent'

// Constants
export const FLAG_CONTENT = `${MODULE_NAME}/FLAG_CONTENT`
export const REPORT_TO_STAFF = `${MODULE_NAME}/REPORT_TO_STAFF`

/** Longest explanation the server accepts in a report to Hylo staff. */
export const MAX_STAFF_REPORT_LENGTH = 5000

// Action Creators
export function submitFlagContent (category, reason, linkData) {
  return {
    type: FLAG_CONTENT,
    graphql: {
      query: `mutation ($category: String, $reason: String, $linkData: LinkDataInput) {
        flagInappropriateContent(data: {category: $category, reason: $reason, linkData: $linkData}) {
          success
        }
      }`,
      variables: {
        category,
        reason,
        linkData
      }
    },
    meta: {
      optimistic: true
    }
  }
}

/**
 * Report a direct message conversation and/or a person to Hylo staff.
 * The category is one of the server's ModerationAction.STAFF_CATEGORIES.
 */
export function reportToStaff ({ messageThreadId, reportedUserId, category, text }) {
  return {
    type: REPORT_TO_STAFF,
    graphql: {
      query: `mutation ($data: StaffReportInput) {
        reportToStaff(data: $data) {
          success
        }
      }`,
      variables: {
        data: { messageThreadId, reportedUserId, category, text }
      }
    }
  }
}
