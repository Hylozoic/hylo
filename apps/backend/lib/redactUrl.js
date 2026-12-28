/** The URL with token values removed, for logs and error reports. */
export const redactUrl = url => (url || '').replace(/([?&]token=)[^&]*/gi, '$1[redacted]')
