import { Flex, Text } from '@chakra-ui/react'

import { TOP_NAV_HEIGHT } from '@/config/layout'

import { useTableContext } from '../../contexts/TableContext'
import BreadCrumb from './BreadCrumb'
import EditMode from './EditMode'
import ImportExportToolbar from './ImportExportToolbar'
import RefreshButton from './RefreshButton'

function TableBanner() {
  const { tableName, role } = useTableContext()

  return (
    <Flex
      px={{ base: 4, md: 8 }}
      h={TOP_NAV_HEIGHT}
      flexShrink={0}
      alignItems="center"
      justifyContent="space-between"
      overflow="hidden"
      zIndex={10}
    >
      <Flex alignItems="center" gap={8}>
        {role ? <BreadCrumb /> : <Text textStyle="subhead-1">{tableName}</Text>}
      </Flex>
      <Flex gap={2} mr={{ base: 0, md: '-15px' }}>
        <RefreshButton />
        <EditMode />
        <ImportExportToolbar />
      </Flex>
    </Flex>
  )
}

export default TableBanner
