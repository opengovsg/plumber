import { gql } from '@apollo/client'

export const FLOW_FIELDS = gql`
  fragment DefaultFlowFields on Flow {
    id
    name
    active
    updatedAt
    steps {
      id
      type
      key
      appKey
      iconUrl
      webhookUrl
      status
      position
      createdAt
      flowId
      connection {
        id
        key
        verified
        generation
        createdAt
        formattedData {
          screenName
          env
        }
        environment {
          id
        }
      }
      parameters
      config {
        stepName
        endStepId
        templateConfig {
          appEventKey
          customTemplate
        }
        approval {
          branch
          stepId
        }
      }
    }
    config {
      errorConfig {
        notificationFrequency
        notificationRecipients
      }
      templateConfig {
        templateId
        formId
        tileId
      }
      attachments {
        name
        displayedValue
        value
        size
        updatedAt
      }
      aiBuilderConfig {
        traceId
      }
    }
    pendingTransfer {
      id
      newOwner {
        id
        email
      }
    }
    template {
      demoVideoDetails {
        url
        title
      }
    }
    role
  }
`

export const GET_FLOW = gql`
  query GetFlow($id: String!) {
    getFlow(id: $id) {
      ...DefaultFlowFields
      collaborators {
        email
        role
      }
    }
  }
  ${FLOW_FIELDS}
`

export const GET_FLOW_WITH_COLLABORATORS = gql`
  query GetFlowWithCollaborators($id: String!) {
    getFlow(id: $id) {
      ...DefaultFlowFields
      collaborators {
        email
        role
      }
    }
  }
  ${FLOW_FIELDS}
`
