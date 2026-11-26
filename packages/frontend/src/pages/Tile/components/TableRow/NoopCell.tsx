import type { CellContext } from '@tanstack/react-table'
import { memo, useCallback } from 'react'

import type { GenericRowData } from '../../types'

const NoopCell = ({ column, table }: CellContext<GenericRowData, unknown>) => {
  const unFocusCell = useCallback(() => {
    table.options.meta?.setActiveCell(null)
  }, [table.options.meta])

  return (
    <div
      style={{
        background: 'white',
        height: '100%',
        width: column.getSize(),
      }}
      onClick={unFocusCell}
    />
  )
}

export default memo(NoopCell)
