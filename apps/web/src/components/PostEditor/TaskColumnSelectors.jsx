import React, { useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from 'components/ui/select'
import { fetchExistingTaskStatuses } from 'store/actions/taskActions'

/**
 * The column a new task starts in on each board: one select per group or space in the To field
 * whose board already has columns (a board nobody has used gets none, and its group is skipped).
 * Each lists the board's columns in order and starts on its first column, or on `preselectStatusId`
 * when that is one of its columns (the editor opened from a column). The rows follow the To field.
 *
 * `choices` is { [groupId]: taskStatusId }; onChange gets the whole new map.
 */
export default function TaskColumnSelectors ({ groups, choices, onChange, preselectStatusId, readOnly }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  // { [groupId]: columns } once loaded; a failed load counts as no board
  const [columnsByGroup, setColumnsByGroup] = useState({})
  const requested = useRef(new Set())
  const groupIds = (groups || []).map(g => g && String(g.id)).filter(Boolean)
  const groupKey = groupIds.join(',')

  useEffect(() => {
    let cancelled = false
    groupIds.filter(id => !requested.current.has(id)).forEach(async id => {
      requested.current.add(id)
      let columns = []
      try {
        const result = await dispatch(fetchExistingTaskStatuses(id))
        columns = result?.payload?.data?.group?.taskStatuses || []
      } catch (e) {
        columns = []
      }
      if (!cancelled) setColumnsByGroup(current => ({ ...current, [id]: columns }))
    })
    return () => { cancelled = true }
  }, [dispatch, groupKey])

  // Each board with columns starts on its first column (or the preselected one); a group taken
  // out of the To field drops its choice
  useEffect(() => {
    const next = {}
    groupIds.forEach(id => {
      const columns = columnsByGroup[id]
      if (!columns || columns.length === 0) return
      const kept = columns.find(c => String(c.id) === String(choices?.[id]))
      const preselected = columns.find(c => String(c.id) === String(preselectStatusId))
      next[id] = String((kept || preselected || columns[0]).id)
    })
    const current = choices || {}
    const same = Object.keys(next).length === Object.keys(current).length &&
      Object.keys(next).every(id => next[id] === String(current[id]))
    if (!same) onChange(next)
  }, [groupKey, columnsByGroup, preselectStatusId])

  const boards = (groups || []).filter(g => g && columnsByGroup[String(g.id)]?.length > 0)
  if (boards.length === 0) return null

  return (
    <>
      {boards.map(group => {
        const id = String(group.id)
        const columns = columnsByGroup[id]
        return (
          <div
            key={id}
            className='flex items-center border-2 border-transparent transition-all bg-input rounded-md p-2 gap-2'
            data-testid='task-column-select-row'
            data-group-id={id}
          >
            <div className='text-xs text-foreground-muted w-[120px] shrink-0 min-w-0'>
              <div>{t('Column')}</div>
              <div className='truncate text-foreground/70' title={group.name}>{group.name}</div>
            </div>
            <div className='min-w-0'>
              <Select
                value={choices?.[id] ? String(choices[id]) : undefined}
                onValueChange={statusId => onChange({ ...(choices || {}), [id]: statusId })}
                disabled={readOnly}
              >
                <SelectTrigger
                  className='w-fit max-w-full border-2 bg-transparent border-foreground/30 rounded-md p-2 text-base'
                  data-testid='task-column-select'
                  aria-label={t('Column on {{name}}', { name: group.name })}
                >
                  <SelectValue placeholder={t('Column')} />
                </SelectTrigger>
                <SelectContent>
                  {columns.map(column => (
                    <SelectItem key={column.id} value={String(column.id)}>{column.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )
      })}
    </>
  )
}
