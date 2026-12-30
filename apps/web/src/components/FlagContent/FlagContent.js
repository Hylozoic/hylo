import { isEmpty, trim } from 'lodash'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { createPortal } from 'react-dom'
import TextareaAutosize from 'react-textarea-autosize'
import { toast } from 'sonner'
import Button from 'components/ui/button'
import Icon from 'components/Icon'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { reportToStaff, submitFlagContent, MAX_STAFF_REPORT_LENGTH } from './FlagContent.store'
import { flagReportMessage } from './flagReportMessage'
import { rootDomId } from 'client/util'

/**
 * Report form. By default a report about a post goes to its groups' moderators.
 * With mode='staff' it goes to Hylo staff and is never anonymous.
 * @param {Object} staffReport - staff mode: what is reported, { messageThreadId } and/or { reportedUserId }
 * @param {string} staffNote - staff mode: what else staff will see, added to the explanation at the top
 */
function FlagContent ({ linkData, onClose, type = 'content', groupNames = [], mode = 'moderators', staffReport, staffNote }) {
  const { t, i18n } = useTranslation()
  const [highlightRequired, setHighlightRequired] = useState(false)
  const [reasonRequired, setReasonRequired] = useState(false)
  const [explanation, setExplanation] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('')
  const [subtitle, setSubtitle] = useState(t('What was wrong?'))
  const [sending, setSending] = useState(false)
  const dispatch = useDispatch()
  const isStaffReport = mode === 'staff'
  // The server refuses "other" without an explanation
  const staffExplanationMissing = isStaffReport && selectedCategory === 'other' && isEmpty(trim(explanation))

  const closeModal = () => {
    setHighlightRequired(false)
    if (onClose) {
      onClose()
    }
  }

  // Add escape key handler
  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        closeModal()
      }
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [])

  const isExplanationOptional = (selectedCategory) =>
    (selectedCategory || selectedCategory) !== 'other'

  const submit = () => {
    if (isEmpty(selectedCategory)) {
      setReasonRequired(true)
      return
    }

    if (isStaffReport) {
      if (staffExplanationMissing) {
        setHighlightRequired(true)
        return false
      }
      submitToStaff()
      return true
    }

    if (!isExplanationOptional() && isEmpty(trim(explanation))) {
      setHighlightRequired(true)
      updateSelected(selectedCategory)
    } else {
      dispatch(submitFlagContent(selectedCategory, trim(explanation), linkData))
      toast.success(flagReportMessage(t, i18n.language, groupNames))
      closeModal()
      return true
    }

    return false
  }

  // Stays open until the report is in, so a failure doesn't lose what was written
  const submitToStaff = async () => {
    setSending(true)
    try {
      await dispatch(reportToStaff({ ...staffReport, category: selectedCategory, text: trim(explanation) }))
    } catch {
      toast.error(t('Your report could not be sent. Please try again.'))
      setSending(false)
      return
    }
    toast.success(t('Thanks. Your report went to the Hylo team.'))
    closeModal()
  }

  const updateSelected = (selectedCategory) => {
    setSelectedCategory(selectedCategory)

    const required = !isExplanationOptional(selectedCategory) && highlightRequired
      ? ` ${t('(explanation required)')}`
      : ''
    const newSubtitle = t('Why was this {{type}} \'{{selectedCategory}}\'{{required}}?', {
      type,
      selectedCategory,
      required
    })
    setSubtitle(newSubtitle)
  }

  const options = [
    { label: t('Inappropriate Content'), id: 'inappropriate' },
    { label: t('Spam'), id: 'spam' },
    { label: t('Offensive'), id: 'offensive' },
    { label: t('Abusive'), id: 'abusive' },
    { label: t('Illegal'), id: 'illegal' },
    ...(isStaffReport ? [{ label: t('Safety concern'), id: 'safety' }] : []),
    { label: t('Other'), id: 'other' }
  ]

  const modalContent = (
    <div
      className='fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-darkening/50 dark:bg-darkening/90 backdrop-blur-sm pointer-events-auto'
      onClick={closeModal}
    >
      <div
        className='relative bg-background rounded-lg shadow-xl w-full max-w-[750px] max-h-[90vh] overflow-y-auto p-6'
        onClick={(e) => e.stopPropagation()}
      >
        <div className='flex flex-row items-center justify-between mb-4'>
          <h2 className='text-xl font-semibold'>{isStaffReport ? t('Report to Hylo') : t('Explanation for Flagging')}</h2>
          <button onClick={closeModal} className='text-foreground/70 hover:text-foreground transition-colors'>
            <Icon name='Ex' className='w-5 h-5' />
          </button>
        </div>

        <div className='space-y-4'>
          {isStaffReport && (
            <p className='text-foreground/80 text-sm' data-testid='staff-report-explainer'>
              {t("This report goes to the Hylo team, not to group moderators. It isn't anonymous: they will see your name, the reason you pick and what you write here.")}
              {staffNote && ` ${staffNote}`}
            </p>
          )}
          <div className={`space-y-2 ${reasonRequired ? 'ring-2 ring-red-500 rounded-lg' : ''}`}>
            <Select
              value={selectedCategory}
              onValueChange={updateSelected}
            >
              <SelectTrigger className='w-full'>
                {selectedCategory ? options.find(opt => opt.id === selectedCategory)?.label : t('Select a reason')}
              </SelectTrigger>
              <SelectContent>
                {options.map(option => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {reasonRequired && (
              <p className='text-red-500 text-sm'>{t('Please select a reason')}</p>
            )}
          </div>

          <TextareaAutosize
            className={`w-full min-h-[120px] p-3 rounded-lg border-2 ${
              highlightRequired && (!isExplanationOptional() || staffExplanationMissing) ? 'border-red-500' : 'border-foreground/10'
            } bg-transparent text-foreground/80 focus:outline-none focus:ring-2 focus:ring-accent placeholder:text-foreground/50`}
            minRows={4}
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder={isStaffReport ? t('What happened?') : subtitle}
            aria-label={isStaffReport ? t('What happened?') : undefined}
            maxLength={isStaffReport ? MAX_STAFF_REPORT_LENGTH : undefined}
          />
          {isStaffReport && (
            <div className='flex justify-between gap-2 text-sm'>
              <p className='text-red-500' role='alert'>
                {highlightRequired && staffExplanationMissing && t('Please explain what happened')}
              </p>
              <span className='text-foreground/60'>{explanation.length} / {MAX_STAFF_REPORT_LENGTH}</span>
            </div>
          )}

          <div className='flex justify-end space-x-2'>
            <Button variant='outline' onClick={closeModal}>
              {t('Cancel')}
            </Button>
            <Button
              variant='secondary'
              onClick={submit}
              disabled={isEmpty(selectedCategory) || sending}
            >
              {t('Submit')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )

  return document.getElementById(rootDomId)
    ? createPortal(modalContent, document.getElementById(rootDomId))
    : null
}

export default FlagContent
