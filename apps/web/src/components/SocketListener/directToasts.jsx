import React from 'react'
import { toast } from 'sonner'
import { TextHelpers } from '@hylo/shared'
import {
  bodyForNotification,
  imageForNotification,
  isDirectAction,
  titleForNotification,
  urlForNotification
} from '@hylo/presenters/NotificationPresenter'
import RoundImage from 'components/RoundImage'
import { escapeTranslationValues } from 'util/escapeTranslationValues'

const MESSAGE_PREVIEW_LENGTH = 100

const pathOf = url => url.split(/[?#]/)[0].replace(/\/+$/, '')

/** Whether the member is already on the page a notification points to. A post can be open in any view. */
function isOnTarget (pathname, url, postId) {
  const currentPath = pathOf(pathname)
  return currentPath === pathOf(url) || (!!postId && new RegExp(`/post/${postId}(/|$)`).test(currentPath))
}

/**
 * Shows a toast for a notification aimed at the member: a mention, a reply to them or an approved
 * join request. The desktop app already shows a system notification for these.
 */
export function showNotificationToast (notification, { t, pathname, open }) {
  if (window.electron || !isDirectAction(notification)) return

  const url = urlForNotification(notification)
  if (!url || isOnTarget(pathname, url, notification.activity.post?.id)) return

  // Names and post text are user input, and these strings are rendered as HTML
  const tEscaped = escapeTranslationValues(t)
  toast(<span dangerouslySetInnerHTML={{ __html: titleForNotification(notification, tEscaped) }} />, {
    id: `notification-${notification.id}`,
    description: <span dangerouslySetInnerHTML={{ __html: bodyForNotification(notification, tEscaped) }} />,
    icon: <RoundImage url={imageForNotification(notification)} small />,
    action: { label: t('View'), onClick: () => open(url) }
  })
}

/** Shows a toast for a new direct message. `sender` is left out when we don't know who sent it. */
export function showMessageToast (message, { t, sender, open }) {
  toast(sender?.name ? t('{{name}} sent you a message', { name: sender.name }) : t('New Message'), {
    id: `message-${message.id}`,
    description: TextHelpers.presentHTMLToText(message.text, { truncate: MESSAGE_PREVIEW_LENGTH }) || undefined,
    icon: sender?.avatarUrl ? <RoundImage url={sender.avatarUrl} small /> : undefined,
    action: { label: t('View'), onClick: () => open(`/messages/${message.messageThread}`) }
  })
}
