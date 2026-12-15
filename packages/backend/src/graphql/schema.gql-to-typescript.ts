import type { ITemplate } from '@plumber/types'

import type paginate from '@/helpers/pagination'
import type App from '@/models/app'
import type Execution from '@/models/execution'
import type ExecutionStep from '@/models/execution-step'
import type Flow from '@/models/flow'
import type FlowCollaborator from '@/models/flow-collaborators'
import type FlowTransfer from '@/models/flow-transfers'
import type TableMetadata from '@/models/table-metadata'

export type AppGraphQLType = App

export type ExecutionStepGraphQLType = ExecutionStep

export type FlowCollaboratorGraphQLType = FlowCollaborator

export type TableMetadataGraphQLType = TableMetadata

export type FlowTransferGraphQLType = FlowTransfer

// isBuiltIn comes from the Template field resolver.
export type TemplateGraphQLType = ITemplate

// TODO: check if there is a better way to express connections
export type ExecutionStepConnectionGraphQLType = ReturnType<
  typeof paginate<ExecutionStep>
>

export type ExecutionConnectionGraphQLType = ReturnType<
  typeof paginate<Execution>
>

export type FlowConnectionGraphQLType = ReturnType<typeof paginate<Flow>>

// This is a special stub that enables us to group all our admin-related
// queries into a special AdminQuery object. See @/graphql/query-resolvers for
// more context.
export type AdminQueryGraphQLType = Record<string, never>
