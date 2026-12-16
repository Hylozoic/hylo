import { DateTime } from 'luxon'
import { calendarTimes, isMultiday, SINGLE_TIME_MINUTES } from './calendar-util'

const local = (iso) => DateTime.fromISO(iso).toISO()
const minutesBetween = ({ startTime, endTime }) => DateTime.fromISO(endTime).diff(DateTime.fromISO(startTime), 'minutes').minutes

describe('calendarTimes', () => {
  it('keeps the start and end of a post that has both', () => {
    const times = calendarTimes({ startTime: local('2031-03-10T10:00:00'), endTime: local('2031-03-10T12:00:00') })
    expect(minutesBetween(times)).toBe(120)
  })

  it('shows a task with only a due date at that time, for a short while', () => {
    const due = local('2031-03-15T09:00:00')
    const times = calendarTimes({ type: 'task', startTime: null, endTime: due })
    expect(DateTime.fromISO(times.startTime).toMillis()).toBe(DateTime.fromISO(due).toMillis())
    expect(minutesBetween(times)).toBe(SINGLE_TIME_MINUTES)
  })

  it('shows a post with only a start at its start', () => {
    const start = local('2031-03-20T09:00:00')
    const times = calendarTimes({ startTime: start, endTime: null })
    expect(DateTime.fromISO(times.startTime).toMillis()).toBe(DateTime.fromISO(start).toMillis())
    expect(minutesBetween(times)).toBe(SINGLE_TIME_MINUTES)
  })

  it('keeps a late due date within its day', () => {
    const post = { type: 'task', endTime: local('2031-03-15T23:50:00') }
    expect(isMultiday(post)).toBe(false)
    expect(DateTime.fromISO(calendarTimes(post).endTime).day).toBe(15)
  })
})
