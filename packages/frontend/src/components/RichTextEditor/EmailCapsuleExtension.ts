import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const EMAIL_REGEX = /[^\s,;]+@[^\s,;]+\.[^\s,;]+/g
const SEPARATOR_AFTER_REGEX = /^\s*[,;]/

function createFakeCaret(): HTMLElement {
  const caret = document.createElement('span')
  caret.className = 'email-fake-caret'
  return caret
}

function hasFakeCaret(doc: ProseMirrorNode, pos: number): boolean {
  const $pos = doc.resolve(pos)
  const textBefore = $pos.parent.textBetween(
    0,
    $pos.parentOffset,
    undefined,
    '\ufffc',
  )
  return /[,;]\s*$/.test(textBefore)
}

// True once the user finishes an email with a separator key. Any edit resets it.
const emailCapsuleKey = new PluginKey<boolean>('emailCapsule')

/**
 * Single email fields have no separator in their text, so the separator key
 * only marks the email as finished.
 */
export function markEmailFinished(view: EditorView): void {
  view.dispatch(view.state.tr.setMeta(emailCapsuleKey, true))
}

/**
 * Styles finished emails as grey capsules. This is a decoration, so the saved
 * text is unchanged and variable chips keep their own look.
 */
export const EmailCapsule = Extension.create({
  name: 'emailCapsule',

  addProseMirrorPlugins() {
    const { editor } = this
    return [
      new Plugin({
        key: emailCapsuleKey,
        state: {
          init: () => false,
          apply: (tr, isFinishedByKey) =>
            tr.getMeta(emailCapsuleKey) ??
            (tr.docChanged ? false : isFinishedByKey),
        },
        props: {
          decorations: (state) => {
            const { doc } = state
            const isFinishedByKey = emailCapsuleKey.getState(state) === true
            const { selection } = state
            const caretPos =
              selection.empty && editor.isFocused ? selection.from : null
            const decorations: Decoration[] = []
            doc.descendants((node, pos) => {
              if (!node.isText || !node.text) {
                return
              }
              for (const match of node.text.matchAll(EMAIL_REGEX)) {
                const end = match.index + match[0].length
                // While focused, the email being typed stays plain text until
                // its separator is typed. Unfocused emails are always final.
                const isFinished =
                  !editor.isFocused ||
                  isFinishedByKey ||
                  SEPARATOR_AFTER_REGEX.test(node.text.slice(end))
                if (!isFinished) {
                  continue
                }
                const from = pos + match.index
                decorations.push(
                  Decoration.inline(from, from + match[0].length, {
                    class: 'email-capsule',
                    // Matches the variable badge, apart from the colour.
                    style:
                      'background: var(--chakra-colors-primary-100); border-radius: 50px; padding: 4px 12px; margin: 0 3px; font-size: 0.875rem; font-weight: 500; line-height: 16px; color: #666C7A;',
                  }),
                )
              }
              // The separator and its trailing space stay in the saved text but
              // are hidden, so the gap after a capsule is only its margin.
              for (const match of node.text.matchAll(/[,;]\s*/g)) {
                const from = pos + match.index
                // Browsers draw no caret inside zero-size text, so a drawn
                // caret stands in for it.
                if (from + match[0].length === caretPos) {
                  decorations.push(
                    Decoration.widget(caretPos, createFakeCaret, {
                      side: -1,
                      key: 'email-fake-caret',
                    }),
                  )
                }
                decorations.push(
                  Decoration.inline(from, from + match[0].length, {
                    style: 'font-size: 0;',
                  }),
                )
              }
            })
            return DecorationSet.create(doc, decorations)
          },
          attributes: (state): Record<string, string> =>
            state.selection.empty &&
            editor.isFocused &&
            hasFakeCaret(state.doc, state.selection.from)
              ? { class: 'email-fake-caret-active' }
              : {},
        },
      }),
    ]
  },
})
