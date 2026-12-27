'use client'

import React from 'react'
import CalendarHeader from './header/calendar-header'
import CalendarBody from './body/calendar-body'
import CalendarBodyDayCalendar from './body/day/calendar-body-day-calendar'
import CalendarHeaderActions from './header/actions/calendar-header-actions'
import CalendarHeaderDateChevrons from './header/date/calendar-header-date-chevrons'
import CalendarHeaderActionsMode from './header/actions/calendar-header-actions-mode'
import CalendarProvider from './calendar-provider'
import { DateTimeHelpers } from '@hylo/shared'
import { getLocaleFromLocalStorage } from 'util/locale'
import { calendarTimes, isMultiday } from './calendar-util'
import CalendarBodyDay from './body/day/calendar-body-day'

export default function Calendar ({
  posts,
  group,
  routeParams,
  locationParams,
  querystringParams,
  calendarIconIsToday = true,
  date,
  setDate,
  mode,
  setMode,
  updateCalendarView
}) {
  // map posts objects to calendar "event" objects
  const events = posts.map((post) => {
    const { startTime, endTime } = calendarTimes(post)
    return {
      id: post.id,
      start: DateTimeHelpers.toDateTime(startTime, { locale: getLocaleFromLocalStorage() }).toJSDate(),
      end: DateTimeHelpers.toDateTime(endTime, { locale: getLocaleFromLocalStorage() }).toJSDate(),
      title: post.title,
      type: post.type,
      multiday: isMultiday(post),
      post
    }
  })

  return (
    <CalendarProvider
      events={events}
      group={group}
      routeParams={routeParams}
      locationParams={locationParams}
      querystringParams={querystringParams}
      mode={mode}
      setMode={setMode}
      date={date}
      setDate={setDate}
      updateCalendarView={updateCalendarView}
      calendarIconIsToday={calendarIconIsToday}
    >
      <div className='lg:hidden'>
        <CalendarBodyDayCalendar />
        <CalendarBodyDay />
      </div>
      <div className='hidden lg:block'>
        <CalendarHeader>
          <CalendarHeaderDateChevrons />
          <CalendarHeaderActions>
            <CalendarHeaderActionsMode />
          </CalendarHeaderActions>
        </CalendarHeader>
        <CalendarBody />
      </div>
    </CalendarProvider>
  )
}
