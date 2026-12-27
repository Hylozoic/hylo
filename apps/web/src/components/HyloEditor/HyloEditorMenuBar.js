import React, { useEffect, useRef, useState } from 'react'
import {
  Bold, Italic, SquareCode, Strikethrough, Underline,
  List, ListOrdered, Link,
  IndentIncrease, Code, ImagePlus,
  Undo2, Redo2, RemoveFormatting,
  Heading1, Heading2, Heading3, Video
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import Button from 'components/ui/button'
import { Popover, PopoverTrigger, PopoverContent } from 'components/ui/popover'
import EmojiInsertButton from 'components/EmojiInsertButton'
import UploadAttachmentButton from 'components/UploadAttachmentButton'
import { cn } from 'util/index'
import { getVideoEmbedUrl } from 'util/isPlayableVideoUrl'
import insertContentAsUndoStep from './insertContentAsUndoStep'
import { normalizeUserLinkHref } from 'util/url'
import useInlineImageDrop from './useInlineImageDrop'

// export function addIframe (editor) {
//   const url = window.prompt('URL of video or content to embed')

//   if (url) {
//     editor.chain().focus().setIframe({ src: url }).run()
//   }
// }

/**
 * Handle adding or updating a video embed
 * Validates YouTube and Vimeo URLs and inserts/updates the video node
 */
function setVideo (editor) {
  const videoSrc = editor.getAttributes('video').src
  const input = window.prompt('Video URL', videoSrc)

  // cancelled
  if (input === null) {
    return
  }

  // empty
  if (input === '') {
    if (editor.isActive('video')) {
      editor.commands.deleteSelection()
    }
    return
  }

  // validate url is from youtube or vimeo
  if (!input.match(/youtube|youtu\.be|vimeo/)) {
    return window.alert('Sorry, your video must be hosted on YouTube or Vimeo.')
  }

  // get the src value from embed code if all pasted in
  const srcCheck = input.match(/src="(?<src>.+?)"/)
  const rawSrc = srcCheck ? srcCheck.groups.src : input
  const src = getVideoEmbedUrl(rawSrc)

  if (!src) {
    if (input.match(/vimeo/)) {
      return window.alert('Sorry, your Vimeo URL should be a valid Vimeo video URL.')
    }
    return window.alert('Sorry, your YouTube URL should be a valid YouTube video URL.')
  }

  if (editor.isActive('video')) {
    editor.commands.updateAttributes('video', { src })
  } else {
    editor.chain().focus().insertContent(`<video data-type="embed" src="${src}"></video>`).run()
  }
}

export default function HyloEditorMenuBar ({ className, editor, extendedMenu, type, id, groupIds, onInsertEmoji }) {
  const [linkModalOpen, setLinkModalOpen] = useState(false)
  const [linkPopoverMode, setLinkPopoverMode] = useState('add')
  const { t } = useTranslation()
  // Images dropped or pasted into a page/welcome editor go where they're dropped, like the Image button
  useInlineImageDrop(editor, { type, id, groupIds, enabled: extendedMenu })

  if (!editor) return null

  return (
    <div className={cn('flex items-center w-full opacity-70 hover:opacity-100 transition-all flex-wrap', className)}>
      {extendedMenu && (
        <HyloEditorMenuBarButton
          Icon={Heading1}
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          active={editor.isActive('heading', { level: 1 })}
        />
      )}
      {extendedMenu && (
        <HyloEditorMenuBarButton
          Icon={Heading2}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          active={editor.isActive('heading', { lebel: 2 })}
        />
      )}
      {extendedMenu && (
        <HyloEditorMenuBarButton
          Icon={Heading3}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          active={editor.isActive('heading', { level: 3 })}
        />
      )}
      <HyloEditorMenuBarButton
        Icon={Bold}
        onClick={() => editor.chain().focus().toggleBold().run()}
        active={editor.isActive('bold')}
      />
      <HyloEditorMenuBarButton
        Icon={Italic}
        onClick={() => editor.chain().focus().toggleItalic().run()}
        active={editor.isActive('italic')}
      />

      <HyloEditorMenuBarButton
        Icon={Underline}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
        active={editor.isActive('underline')}
        title={t('Underline')}
      />

      <HyloEditorMenuBarButton
        Icon={Strikethrough}
        onClick={() => editor.chain().focus().toggleStrike().run()}
        active={editor.isActive('strike')}
        title={t('Strikethrough')}
        hideOnMobile
      />

      <HyloEditorMenuBarButton
        Icon={Code}
        onClick={() => editor.chain().focus().toggleCode().run()}
        active={editor.isActive('code')}
        hideOnMobile
      />

      <div className='relative inline-block hidden xs:block'>
        <Popover
          onOpenChange={(v) => {
            setLinkModalOpen(v)
            if (v) {
              setLinkPopoverMode(editor.isActive('link') ? 'edit' : 'add')
            }
          }}
          open={linkModalOpen}
        >
          <PopoverTrigger asChild>
            <button
              tabIndex='-1'
              type='button'
              onMouseDown={(e) => e.preventDefault()}
              title={editor.isActive('link') ? t('Edit link') : t('Add a link')}
              className={cn(
                'text-md rounded p-2 transition-all duration-250 ease-in-out hover:bg-foreground/10 cursor-pointer',
                { 'bg-foreground/10': editor.isActive('link') }
              )}
            >
              <Link size={14} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side='right'
            align='start'
            // Page/welcome dialogs portal at z-[1100]; default popover z-[200] opens behind them.
            className='!p-0 !w-[340px] z-[1200]'
          >
            <AddLinkBox
              editor={editor}
              setLinkModalOpen={setLinkModalOpen}
              isOpen={linkModalOpen}
              isEditingLink={linkPopoverMode === 'edit'}
            />
          </PopoverContent>
        </Popover>
      </div>

      {/* Mouse/trackpad only: on touch devices the keyboard has emoji */}
      <EmojiInsertButton
        onSelect={onInsertEmoji || (emoji => insertContentAsUndoStep(editor, emoji))}
        className='text-md rounded p-2 transition-all duration-250 ease-in-out hover:bg-foreground/10 text-foreground'
        iconClassName='w-4 h-4'
        // Page/welcome dialogs portal at z-[1100]; default popover z-[200] opens behind them.
        contentClassName='z-[1200]'
        dataTestId='editor-toolbar-emoji-button'
        side='bottom'
        align='start'
      />

      {extendedMenu && (
        <UploadAttachmentButton
          type={type}
          id={id}
          groupIds={groupIds}
          attachmentType='image'
          onSuccess={(attachment) => editor.commands.setImage({
            src: attachment.url,
            alt: attachment.filename,
            title: attachment.filename
          })}
          allowMultiple
        >
          <HyloEditorMenuBarButton Icon={ImagePlus} />
        </UploadAttachmentButton>
      )}

      {extendedMenu && (
        <HyloEditorMenuBarButton
          Icon={Video}
          onClick={() => setVideo(editor)}
        />
      )}

      <div className={cn('bg-foreground bg-opacity-30 w-px')} />

      <HyloEditorMenuBarButton
        Icon={List}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
        active={editor.isActive('bulletList')}
      />

      <HyloEditorMenuBarButton
        Icon={ListOrdered}
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
        active={editor.isActive('orderedList')}
      />

      <div className={cn('bg-foreground bg-opacity-30 w-px')} />

      <HyloEditorMenuBarButton
        Icon={IndentIncrease}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
        active={editor.isActive('blockquote')}
      />

      <HyloEditorMenuBarButton
        Icon={SquareCode}
        onClick={() => editor.chain().focus().toggleCodeBlock().run()}
        active={editor.isActive('codeBlock')}
        hideOnMobile
      />

      <div className={cn('bg-foreground bg-opacity-30 w-px hidden xs:block')} />

      <HyloEditorMenuBarButton
        Icon={Undo2}
        onClick={() => editor.chain().focus().undo().run()}
        hideOnMobile
      />

      <HyloEditorMenuBarButton
        Icon={Redo2}
        onClick={() => editor.chain().focus().redo().run()}
        hideOnMobile
      />

      <HyloEditorMenuBarButton
        Icon={RemoveFormatting}
        onClick={() => {
          editor.chain().focus().clearNodes().unsetAllMarks().run()
        }}
        hideOnMobile
      />
    </div>
  )
}

function HyloEditorMenuBarButton ({ active, Icon, onClick, title, hideOnMobile = false }) {
  return (
    <button
      tabIndex='-1'
      onClick={onClick}
      title={title}
      aria-label={title}
      className={cn(
        'text-md rounded p-2 transition-all duration-250 ease-in-out hover:bg-foreground/10 cursor-pointer',
        { 'bg-foreground/10': active },
        { 'hidden xs:block': hideOnMobile }
      )}
    >
      <Icon className='text-foreground w-4 h-4' />
    </button>
  )
}

export const AddLinkBox = ({ editor, setLinkModalOpen, isOpen, isEditingLink = false }) => {
  const [linkUrl, setLinkUrl] = useState('')
  const [linkText, setLinkText] = useState('')
  const urlFieldRef = useRef()
  const { t } = useTranslation()

  useEffect(() => {
    if (!isOpen) {
      setLinkUrl('')
      setLinkText('')
      return
    }

    if (isEditingLink && editor.isActive('link')) {
      editor.chain().extendMarkRange('link').run()
    }

    const { from, to } = editor.state.selection
    const href = editor.getAttributes('link').href || ''
    const text = editor.state.doc.textBetween(from, to, ' ')
    setLinkUrl(href)
    setLinkText(text)

    if (urlFieldRef.current) {
      urlFieldRef.current.focus()
    }
  }, [isOpen, isEditingLink, editor])

  const closeModal = () => {
    setLinkModalOpen(false)
  }

  /**
   * Applies URL and optional display text to the current selection, or removes the link if URL is empty while editing.
   */
  const applyLink = (e) => {
    e.preventDefault()
    const trimmedUrl = linkUrl.trim()
    const normalizedHref = trimmedUrl ? normalizeUserLinkHref(trimmedUrl) : ''
    const displayText = (linkText.trim() || normalizedHref || '').trim()

    if (!normalizedHref) {
      if (isEditingLink && editor.isActive('link')) {
        editor.chain().focus().extendMarkRange('link').unsetLink().run()
        closeModal()
      }
      return
    }

    let chain = editor.chain().focus()
    if (editor.isActive('link')) {
      chain = chain.extendMarkRange('link')
    }
    chain
      .deleteSelection()
      .insertContent({
        type: 'text',
        text: displayText || normalizedHref,
        marks: [{ type: 'link', attrs: { href: normalizedHref } }]
      })
      .run()

    closeModal()
  }

  const handleRemoveLink = () => {
    if (editor.isActive('link')) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
    }
    closeModal()
  }

  const primaryIsRemove = isEditingLink && !linkUrl.trim()
  const primaryDisabled = !isEditingLink && !linkUrl.trim()

  return (
    <div className={cn('bg-popover rounded-md p-4 shadow-md relative')}>
      <button type='button' onClick={closeModal} className='absolute top-2 right-2 text-popover-foreground'>
        ×
      </button>
      <form onSubmit={applyLink} className='flex flex-col gap-3 pt-1'>
        <span className='text-sm font-medium text-popover-foreground'>
          {isEditingLink ? t('Edit link') : t('Add link')}
        </span>
        <label className='flex flex-col gap-1 w-full text-xs text-popover-foreground'>
          {t('Link text')}
          <input
            type='text'
            value={linkText}
            onChange={(e) => setLinkText(e.target.value)}
            className='w-full bg-input p-2 rounded-md border border-border text-sm'
          />
        </label>
        <label className='flex flex-col gap-1 w-full text-xs text-popover-foreground'>
          {t('URL')}
          <input
            type='text'
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            ref={urlFieldRef}
            className='w-full bg-input p-2 rounded-md border border-border text-sm'
          />
        </label>
        <div className='flex flex-wrap gap-2 justify-end w-full'>
          <Button type='button' variant='ghost' size='sm' onClick={closeModal}>
            {t('Cancel')}
          </Button>
          {primaryIsRemove
            ? (
              <Button type='button' variant='destructive' size='sm' onClick={handleRemoveLink}>
                {t('Remove link')}
              </Button>)
            : (
              <Button type='submit' size='sm' disabled={primaryDisabled}>
                {isEditingLink ? t('Save') : t('Add')}
              </Button>)}
        </div>
      </form>
    </div>
  )
}
