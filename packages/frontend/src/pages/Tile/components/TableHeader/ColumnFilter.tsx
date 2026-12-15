import { Box, Flex, Text } from '@chakra-ui/react'
import { Input } from '@opengovsg/design-system-react'
import type { Column } from '@tanstack/react-table'
import { debounce } from 'lodash'
import { useCallback, useMemo, useState } from 'react'

import type { GenericRowData } from '../../types'

interface ColumnFilterProps {
  column: Column<GenericRowData, unknown>
}

export const ColumnFilter = ({ column }: ColumnFilterProps) => {
  const [value, setValue] = useState<string>(
    (column.getFilterValue() || '') as string,
  )

  const setFilterDebounced = useMemo(
    () =>
      debounce((value: string) => {
        column.setFilterValue(value)
      }, 500),
    [column],
  )

  const onChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue(e.target.value)
      setFilterDebounced(e.target.value)
    },
    [setFilterDebounced],
  )

  const onClear = useCallback(() => {
    setValue('')
    column.setFilterValue('')
  }, [column])

  return (
    <Box textStyle="subhead-2" fontWeight={500} py={2}>
      <Flex justifyContent="space-between" w="100%" mb={3}>
        <Text textStyle="subhead-2">Filter</Text>
        {!!column.getFilterValue() && (
          <Text
            color="primary.500"
            textStyle="subhead-2"
            textDecor="underline"
            cursor="pointer"
            onClick={onClear}
          >
            Clear
          </Text>
        )}
      </Flex>
      <Input onChange={onChange} value={value} placeholder="Filter text" />
    </Box>
  )
}
