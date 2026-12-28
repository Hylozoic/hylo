import { isEmpty } from 'lodash'
import React, { useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { useTranslation } from 'react-i18next'
import TextareaAutosize from 'react-textarea-autosize'
import { toast } from 'sonner'
import Button from 'components/ui/button'
import Checkbox from 'components/ui/checkbox'
import { Label } from 'components/ui/label'
import Icon from 'components/Icon'
import MultiSelect from 'components/MultiSelect'
import fetchPlatformAgreements from 'store/actions/fetchPlatformAgreements'
import { createModerationAction } from 'store/actions/moderationActions'
import { agreementsURL } from 'store/constants'
import presentGroup from 'store/presenters/presentGroup'
import getGroupForDetail from 'store/selectors/getGroupForDetails'
import getPlatformAgreements from 'store/selectors/getPlatformAgreements'
import { groupUrl } from '@hylo/navigation'
import Tooltip from 'components/Tooltip'
import { useEffectiveGroupSlug, useGroupRouteOpts } from 'contexts/SpaceGroupContext'
import getGroupForSlug from 'store/selectors/getGroupForSlug'
import { flagReportMessage } from 'components/FlagContent/flagReportMessage'

/**
 * Report form for a group's moderators.
 * @param {Object} linkData - { id, slug } of the post and its group. With a commentId the report
 *   is about that comment, and goes to the group in slug even when another group is being viewed.
 */
const FlagGroupContent = ({ onClose, onFlag, linkData, type = 'content', groupNames = [] }) => {
  const { t, i18n } = useTranslation()
  const dispatch = useDispatch()
  const { id, slug, commentId } = linkData || {}
  const effectiveGroupSlug = useEffectiveGroupSlug()
  const { parentGroupSlug, spaceSlug } = useGroupRouteOpts()
  const groupSlug = commentId ? slug : (effectiveGroupSlug || slug)

  useEffect(() => {
    dispatch(fetchPlatformAgreements())
  }, [])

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

  const platformAgreements = useSelector(getPlatformAgreements)
  const currentGroup = useSelector(state => getGroupForDetail(state, { slug: groupSlug }))
  const parentGroup = useSelector(state => {
    if (spaceSlug && parentGroupSlug && groupSlug === effectiveGroupSlug) return getGroupForSlug(state, parentGroupSlug)
    return null
  })
  const group = presentGroup(currentGroup)
  const agreementsSource = presentGroup(parentGroup) || group

  const agreements = (agreementsSource?.agreements?.length
    ? agreementsSource.agreements
    : group?.agreements) || []
  const agreementsGroupName = agreementsSource?.name || group?.name
  const groupAgreementsUrl = agreementsSource
    ? groupUrl(agreementsSource.slug) + '/about#agreements'
    : ''

  const [anonymous, setAnonymous] = useState(false)
  const [explanation, setExplanation] = useState('')
  const [sending, setSending] = useState(false)
  const explanationPlaceholder = t('What was wrong?')
  const [agreementsSelected, setAgreementsSelected] = useState([])
  const [platformAgreementsSelected, setPlatformAgreementsSelected] = useState([])

  const isValid = () => {
    if (isEmpty(agreementsSelected) && isEmpty(platformAgreementsSelected)) return false
    if (explanation.trim().length < 1) return false
    return true
  }

  const closeModal = () => {
    if (onClose) {
      onClose()
    }
  }

  const handleAgreementsSelect = (selected) => {
    if (agreementsSelected.includes(selected)) {
      setAgreementsSelected(agreementsSelected.filter(ag => ag !== selected))
    } else {
      setAgreementsSelected([...agreementsSelected, selected])
    }
  }

  const handlePlatformAgreementsSelect = (selected) => {
    if (platformAgreementsSelected.includes(selected)) {
      setPlatformAgreementsSelected(platformAgreementsSelected.filter(ag => ag !== selected))
    } else {
      setPlatformAgreementsSelected([...platformAgreementsSelected, selected])
    }
  }

  // Stays open until the report is in, so a failure doesn't lose what was written
  const submit = async () => {
    const slugs = [...new Set([group?.slug, parentGroupSlug].filter(Boolean))]
    setSending(true)
    try {
      await dispatch(createModerationAction({
        text: explanation,
        postId: id,
        ...(commentId && { commentId }),
        groupId: group.id,
        agreements: agreementsSelected,
        platformAgreements: platformAgreementsSelected,
        anonymous
      }, { slugs }))
    } catch {
      toast.error(t('Something went wrong. Please try again.'))
      setSending(false)
      return
    }
    if (onFlag) {
      onFlag({ postId: id, groupId: group.id })
    }
    const reportGroups = groupNames.length ? groupNames : [group?.name]
    toast.success(flagReportMessage(t, i18n.language, reportGroups))
    closeModal()
  }

  return (
    <div
      className='fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-darkening/50 dark:bg-darkening/90 backdrop-blur-sm pointer-events-auto'
      onClick={closeModal}
    >
      <div
        className='relative bg-background rounded-lg shadow-xl w-full max-w-[750px] max-h-[90vh] flex flex-col p-6'
        onClick={(e) => e.stopPropagation()}
      >
        <div className='flex flex-row items-center justify-between mb-4 shrink-0'>
          <h2 className='text-xl font-semibold'>{commentId ? t('Report comment') : t('Explanation for Flagging')}</h2>
          <button onClick={closeModal} className='text-foreground/70 hover:text-foreground transition-colors'>
            <Icon name='Ex' className='w-5 h-5' />
          </button>
        </div>

        <div className='space-y-4 overflow-y-auto px-1 min-h-0'>
          <div className='text-foreground/70 text-sm'>
            {commentId ? t('flaggingCommentExplainer') : t('flaggingExplainer')}
          </div>
          <div className='text-accent text-sm font-medium'>
            {commentId ? t('commentFlagsNeedACategory') : t('flagsNeedACategory')}
          </div>
          <TextareaAutosize
            className='w-full min-h-[120px] p-3 rounded-lg border-2 border-foreground/10 bg-transparent text-foreground/80 focus:outline-none focus:ring-2 focus:ring-accent placeholder:text-foreground/50'
            minRows={4}
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder={explanationPlaceholder}
          />
          {group && agreements.length > 0 && (
            <div className='space-y-3'>
              <h3 className='text-base font-medium'>{t('Not permitted in {{groupName}}', { groupName: agreementsGroupName })}</h3>
              <a
                href={groupAgreementsUrl}
                target='_blank'
                rel='noopener noreferrer'
                className='text-foreground-muted hover:text-foreground/80 text-sm border-2 border-foreground/10 rounded-lg p-1 px-2 w-fit block hover:scale-105 transition-all'
              >
                {t('View group agreements')}
              </a>
              <MultiSelect items={agreements} selected={agreementsSelected} handleSelect={handleAgreementsSelect} />
            </div>
          )}
          <div className='space-y-3'>
            <h3 className='text-base font-medium'>{t('Violations of platform agreements')}</h3>
            <a
              href={agreementsURL}
              target='_blank'
              rel='noopener noreferrer'
              className='text-foreground-muted hover:text-foreground/80 text-sm border-2 border-foreground/10 rounded-lg p-1 px-2 w-fit block hover:scale-105 transition-all'
            >
              {t('View platform agreements')}
            </a>
            <div className='space-y-2'>
              <h5 className='text-sm font-medium text-foreground/70'>{t('Not permitted in Public Spaces')}</h5>
              <MultiSelect
                items={platformAgreements.filter((ag) => ag.type !== 'anywhere')}
                selected={platformAgreementsSelected}
                handleSelect={handlePlatformAgreementsSelect}
              />
            </div>
            <div className='space-y-2'>
              <h5 className='text-sm font-medium text-foreground/70'>{t('Not permitted anywhere on the platform')}</h5>
              <MultiSelect
                items={platformAgreements.filter((ag) => ag.type === 'anywhere')}
                selected={platformAgreementsSelected}
                handleSelect={handlePlatformAgreementsSelect}
              />
            </div>
          </div>
        </div>
        <div className='flex items-center justify-between pt-4 mt-2 border-t border-foreground/10 shrink-0'>
          <div className='flex items-center gap-2'>
            <Checkbox
              id='flag-anonymous'
              checked={anonymous}
              onCheckedChange={value => setAnonymous(!!value)}
            />
            <Label htmlFor='flag-anonymous' className='cursor-pointer font-normal text-sm text-foreground/70'>
              {t('Anonymous (moderators will see your name)')}
            </Label>
          </div>
          <Button
            variant='secondary'
            onClick={submit}
            disabled={!isValid() || sending}
            data-tooltip-content={commentId
              ? t('Select an agreement and add an explanation for why you are reporting this comment')
              : t('Select an agreement and add an explanation for why you are flagging this post')}
            data-tooltip-id='flagging-submit-tt'
          >
            {t('Submit')}
          </Button>
          <Tooltip
            id='flagging-submit-tt'
            delay={250}
          />
        </div>
      </div>
    </div>
  )
}

export default FlagGroupContent
