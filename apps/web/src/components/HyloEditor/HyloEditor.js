import React, { useRef, useImperativeHandle, useEffect, useState } from 'react'
import { cn } from 'util/index'
import { useTranslation } from 'react-i18next'
import { useEditor, EditorContent, Extension, BubbleMenu } from '@tiptap/react'
import Highlight from '@tiptap/extension-highlight'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import { ScanEye } from 'lucide-react'
import Link from '@tiptap/extension-link'
import PeopleMentions from './extensions/PeopleMentions'
import TopicMentions from './extensions/TopicMentions'
import Video from './extensions/Video'
import HyloEditorMenuBar from './HyloEditorMenuBar'
import insertContentAsUndoStep from './insertContentAsUndoStep'
import 'tippy.js/dist/tippy.css'
import { shouldBailTextSelectionGesture } from 'util/textSelectionTouch'
import classes from './HyloEditor.module.scss'

/**
 * True when a parent contentHTML update should not replace the live editor doc.
 * Empty-to-empty is a no-op; a focused editor with text must not be wiped by
 * a send/reset that pushes empty contentHTML.
 */
export function shouldSkipExternalEditorContent (currentHtml, nextHtml, isFocused) {
  const next = nextHtml || ''
  const current = currentHtml || ''
  const isEmptyHtml = (html) => !html || html === '<p></p>'
  if (next === current || (isEmptyHtml(next) && isEmptyHtml(current))) return true
  if (isEmptyHtml(next) && !isEmptyHtml(current) && isFocused) return true
  return false
}

const HyloEditor = React.forwardRef(({
  className,
  containerClassName = 'hyloEditor',
  contentHTML,
  // See: https://github.com/Hylozoic/hylo-evo/issues/1318
  groupIds,
  maxSuggestions = 7,
  menuClassName = '',
  onAddLink,
  onAddMention,
  onAddTopic,
  onCreate = () => {},
  onUpdate,
  onEnter,
  onAltEnter,
  onEscape,
  onFocus,
  onBlur,
  // Optional: handles the toolbar's emoji button instead of inserting into this editor
  onInsertEmoji,
  placeholder,
  readOnly,
  showMenu = false,
  // In an Open space, also suggest parent-group members. Only for text whose mentions notify them (posts, comments)
  suggestParentMembers = false,
  extendedMenu = false,
  suggestionsThemeName = 'suggestions',
  type = 'post', // Used for the image uploader to know what type of content it's uploading
  blurOnScroll = true
}, ref) => {
  const { t } = useTranslation()
  const editorRef = useRef(null)
  const [initialized, setInitialized] = useState(false)
  const [selectedLink, setSelectedLink] = useState()

  const extensions = [
    // Key events respond are last extension first, these will be last
    Extension.create({
      name: 'KeyboardShortcuts',
      // Keep around for debugging for now:
      // onTransaction: ({ editor, transaction }) => {
      //   console.log('!!!!! looking how to get all link marks', transaction)
      //   transactions.doc.node.forEach(child => {
      //     const [fontSizeMark] = child.marks.filter((m: Mark) => m.type === markType)
      //    })
      // },
      addKeyboardShortcuts () {
        return {
          'Alt-Enter': () => {
            if (!onAltEnter) return false
            return onAltEnter(editor.getHTML())
          },
          Enter: ({ editor }) => {
            if (!onEnter) return false
            return onEnter(editor.getHTML())
          },
          Escape: () => {
            if (!onEscape) return false
            return onEscape()
          }
        }
      }
    }),

    StarterKit.configure({
      heading: {
        levels: [1, 2, 3]
      }
    }),

    Placeholder.configure({ placeholder }),

    Image.configure({
      allowBase64: true,
      HTMLAttributes: {
        class: type === 'welcomePage' ? 'max-w-full h-auto mx-auto' : 'w-full h-auto'
      }
    }),

    Link.extend({
      inclusive: false, // Link doesnt extend as you keep typing text
      // This expands concatenated links back to full href for editing
      parseHTML () {
        return [
          {
            tag: 'a',
            // Special handling for links who's innerHTML has been concatenated by the backend
            contentElement: element => {
              if (element.innerHTML.match(/…$/)) {
                const href = element.getAttribute('href')

                try {
                  const url = new URL(href)
                  element.innerHTML = `${url.hostname}${url.pathname !== '/' ? url.pathname : ''}`
                  return element
                } catch (e) {
                  element.innerHTML = href
                  return element
                }
              }

              return element
            }
          }
        ]
      },
      addOptions () {
        return {
          ...this.parent?.(),
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          HTMLAttributes: {
            target: null
          },
          isAllowedUri: (url, ctx) => {
            onAddLink && onAddLink(url)
            return true
          }
        }
      }
    }),

    PeopleMentions({ onSelection: onAddMention, maxSuggestions, groupIds, suggestParentMembers, suggestionsThemeName }),

    TopicMentions({ onSelection: onAddTopic, maxSuggestions, groupIds, suggestionsThemeName }),

    Highlight,

    Underline,

    Video
  ]

  const onTouchMove = (e) => {
    // Only dismiss the keyboard when scrolling the editor itself — not when the user
    // is selecting text elsewhere in the chat room (e.g. message bodies above).
    if (shouldBailTextSelectionGesture(e.target)) return
    editorRef.current.commands.blur()
  }

  const editor = useEditor({
    content: contentHTML,
    extensions,
    onCreate: ({ editor }) => {
      if (onCreate) onCreate({ editor })
    },
    onUpdate: ({ editor }) => {
      // Don't call onUpdate until the editor is full initialized (including initial content added)
      if (!onUpdate || !initialized) return
      onUpdate(editor.getHTML())
    },
    onFocus: () => {
      if (blurOnScroll) {
        document.addEventListener('touchmove', onTouchMove, { passive: false })
      }
      if (onFocus) {
        onFocus()
      }
    },
    onBlur: () => {
      if (blurOnScroll) {
        document.removeEventListener('touchmove', onTouchMove, { passive: false })
      }
      if (onBlur) {
        onBlur()
      }
    },
    editorProps: {
      transformPastedHTML (html) {
        if (type === 'post') {
          // Remove any images copied any pasted as HTML
          return html.replace(/<img.*?>/g, '') // remove any images copied any pasted as HTML
        }
        return html
      },
      ...(!blurOnScroll && {
        handleDOMEvents: {
          touchstart: (_view, event) => {
            event.stopPropagation()
          },
          touchmove: (_view, event) => {
            event.stopPropagation()
          }
        }
      })
    }
  })

  // Apply parent-driven content. Skip no-ops and do not wipe a message the user
  // has already started after a send/reset pushed empty contentHTML.
  useEffect(() => {
    if (!editor?.isInitialized) return
    if (shouldSkipExternalEditorContent(editor.getHTML(), contentHTML, editor.isFocused)) {
      setInitialized(true)
      return
    }
    editor.commands.setContent(contentHTML)
    setInitialized(true)
  }, [editor?.isInitialized, contentHTML])

  // Dynamic placeholder text
  useEffect(() => {
    if (editor !== null && placeholder !== '') {
      editor.extensionManager.extensions.filter(
        extension => extension.name === 'placeholder'
      )[0].options.placeholder = placeholder
      editor.view.dispatch(editor.state.tr)
    }
  }, [editor, placeholder])

  useEffect(() => {
    if (!editor) return
    if (editor.extensionStorage.mention) {
      editor.extensionStorage.mention.groupIds = groupIds
      editor.extensionStorage.mention.suggestParentMembers = suggestParentMembers
    }
    if (editor.extensionStorage.topic) {
      editor.extensionStorage.topic.groupIds = groupIds
    }
  }, [editor, groupIds, suggestParentMembers])

  useEffect(() => {
    if (!editor) return
    editor.setEditable(!readOnly)
  }, [readOnly])

  useImperativeHandle(ref, () => ({
    blur: () => {
      editorRef.current.commands.blur()
    },
    clearContent: () => {
      // `true` here means it will emit an `onUpdate`
      editorRef.current.commands.clearContent(true)
    },
    focus: position => {
      if (editorRef.current) {
        editorRef.current.commands.focus(position || 'end')
      }
    },
    getHTML: () => {
      return editorRef.current.getHTML()
    },
    getText: () => {
      return editorRef.current.getText()
    },
    // Inserts at the editor's cursor (or replaces the selection) as its own undo step
    insertContent: content => {
      if (editorRef.current) insertContentAsUndoStep(editorRef.current, content)
    },
    isEmpty: () => {
      return editorRef.current ? editorRef.current.isEmpty : true
    },
    setContent: content => {
      editorRef.current.commands.setContent(content)
    }
  }))

  const shouldShowBubbleMenu = ({ editor }) => {
    if (onAddLink && editor.isActive('link')) {
      setSelectedLink(editor.getAttributes('link'))

      return true
    }
  }

  if (!editor) return null

  editorRef.current = editor

  /** Focus the editor when clicking empty space around the (often short) ProseMirror surface. */
  const handleEditorAreaPointerDown = (event) => {
    if (readOnly) return
    if (event.target.closest('.ProseMirror')) return
    editor.chain().focus('end').run()
  }

  return (
    <div className={cn('flex-1', containerClassName)}>
      {showMenu && (
        <HyloEditorMenuBar editor={editor} extendedMenu={extendedMenu} type={type} id={groupIds?.[0]} groupIds={groupIds} className={menuClassName} onInsertEmoji={onInsertEmoji} />
      )}
      <EditorContent
        className={cn(
          'HyloEditor_EditorContent1 global-postContent text-foreground py-3 px-3 cursor-text',
          type === 'welcomePage' && 'hylo-page-html',
          className
        )}
        editor={editor}
        onMouseDown={handleEditorAreaPointerDown}
        onTouchStart={handleEditorAreaPointerDown}
      />
      {editor && (
        <BubbleMenu
          editor={editor}
          tippyOptions={{
            duration: 100,
            arrow: true,
            hideOnClick: true,
            placement: 'bottom',
            offset: [0, 6]
          }}
          shouldShow={shouldShowBubbleMenu}
        >
          <span
            onClick={() => {
              onAddLink(selectedLink?.href, true)
            }}
            className={classes.addLinkPreviewButton}
          >
            <ScanEye size={14} /> {t('Add Preview')}
          </span>
        </BubbleMenu>
      )}
    </div>
  )
})

export default React.memo(HyloEditor)
