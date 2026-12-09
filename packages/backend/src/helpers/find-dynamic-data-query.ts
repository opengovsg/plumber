import type { IApp, IDynamicData } from '@plumber/types'

// IMPORTANT: actions run only through dynamicAction, which needs the editor role.
export function findDynamicDataQuery(
  app: IApp,
  key: string,
): IDynamicData | undefined {
  return app.dynamicData?.find(
    (data): data is IDynamicData =>
      data.key === key && !('type' in data && data.type === 'action'),
  )
}
