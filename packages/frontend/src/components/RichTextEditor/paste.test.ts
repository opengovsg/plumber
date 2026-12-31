// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'

describe('pasting into the editor', () => {
  // Fails when prosemirror-view and prosemirror-model are on incompatible versions.
  it('does not add a blank paragraph between pasted blocks', () => {
    const editor = new Editor({ extensions: [StarterKit] })

    // jsdom has no ClipboardEvent, which pasteHTML creates by default.
    editor.view.pasteHTML(
      "<meta charset='utf-8'><p>First</p>\n<p>Second</p>",
      new Event('paste') as ClipboardEvent,
    )

    expect(editor.getHTML()).toBe('<p>First</p><p>Second</p>')
    editor.destroy()
  })
})
