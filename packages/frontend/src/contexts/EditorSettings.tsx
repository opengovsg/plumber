import type { ReactElement } from 'react'
import { createContext } from 'react'

import type { EditorFlow } from '@/graphql/editor-flow'

interface IEditorSettingsContext {
  flow: EditorFlow
  hasEditPermission: boolean
  hasCollaborators: boolean
}

export const EditorSettingsContext = createContext<IEditorSettingsContext>({
  flow: {} as EditorFlow,
  hasEditPermission: false,
  hasCollaborators: false,
} as IEditorSettingsContext)

interface EditorSettingsProviderProps {
  children: React.ReactNode
  flow: EditorFlow
}

export const EditorSettingsProvider = (
  props: EditorSettingsProviderProps,
): ReactElement => {
  const { children, flow } = props
  const hasEditPermission = flow.role === 'owner' || flow.role === 'editor'

  const hasCollaborators = !!flow?.collaborators?.some(
    (c) => c?.role !== 'owner',
  )

  return (
    <EditorSettingsContext.Provider
      value={{ flow, hasEditPermission, hasCollaborators }}
    >
      {children}
    </EditorSettingsContext.Provider>
  )
}
