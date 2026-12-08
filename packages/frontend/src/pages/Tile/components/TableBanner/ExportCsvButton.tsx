import type { ButtonProps } from '@chakra-ui/react'
import { MenuButton, MenuItem, MenuList } from '@chakra-ui/react'
import { Button, Menu } from '@opengovsg/design-system-react'
import { saveAs } from 'file-saver'
import { useCallback } from 'react'
import { BiChevronDown, BiExport } from 'react-icons/bi'

import { dateString } from '@/helpers/dateTime'

import { useTableContext } from '../../contexts/TableContext'
import { buildCsv } from '../../helpers/build-csv'

const ExportCsvButton = (props: ButtonProps) => {
  const { allDataRef, filteredDataRef, tableColumns, tableName } =
    useTableContext()

  const onExport = useCallback(
    ({ filtered }: { filtered: boolean }) => {
      const dataToSave =
        filtered && filteredDataRef.current.length
          ? filteredDataRef.current
          : allDataRef.current

      const csvString = buildCsv(dataToSave, tableColumns)

      if (csvString === null) {
        return
      }

      const filename = `${tableName
        .trim()
        .replaceAll(/[^a-z0-9]|\r?\n|\r/gimu, '')
        .replaceAll(/\s+/gu, '_')}_${dateString()}.csv`

      /**
       * CAVEAT: we manually add the BOM ('\uFEFF') to ensure that exported csv files can be properly handled in Excel.
       * It avoids garbled characters and preserves special characters.
       */
      const blob = new Blob([`\uFEFF${csvString}`], {
        type: 'text/csv;charset=utf-8',
      })

      saveAs(blob, filename)
    },
    [filteredDataRef, allDataRef, tableColumns, tableName],
  )

  return (
    <Menu gutter={0} colorScheme="secondary">
      <MenuButton
        as={Button}
        variant="clear"
        colorScheme="secondary"
        size="xs"
        leftIcon={<BiExport />}
        rightIcon={<BiChevronDown />}
        {...props}
      >
        Export
      </MenuButton>
      <MenuList borderRadius="md">
        <MenuItem fontSize="sm" onClick={() => onExport({ filtered: false })}>
          All rows
        </MenuItem>
        <MenuItem fontSize="sm" onClick={() => onExport({ filtered: true })}>
          Rows with filters applied
        </MenuItem>
      </MenuList>
    </Menu>
  )
}

export default ExportCsvButton
