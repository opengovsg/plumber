import type AuthenticationStepType from './authentication-step'
import type FieldType from './field'

interface AppInfo {
  name: string
  key: string
  iconUrl: string
  docUrl: string
  primaryColor: string
  fields: FieldType[]
  authenticationSteps?: AuthenticationStepType[]
}

export default AppInfo
