import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'
import useDropdownLabel from '@/hooks/useDropdownLabel'

interface TableNameProps {
  stepId: string
  fileId: string
  tableId: string
}

const TableName = ({
  stepId,
  fileId,
  tableId,
}: TableNameProps): JSX.Element => {
  const fileName = useDropdownLabel({
    stepId,
    sourceKey: 'listFiles',
    value: fileId,
  })

  const tableName = useDropdownLabel({
    stepId,
    sourceKey: 'listTables',
    sourceParameters: { fileId },
    value: tableId,
  })

  return (
    <>
      {tableName ? (
        <MessageValue>
          {truncateConditionLabel(tableName, MAX_VALUE_LENGTH)}
        </MessageValue>
      ) : (
        'your table'
      )}{' '}
      in{' '}
      {fileName ? (
        <MessageValue>
          {truncateConditionLabel(fileName, MAX_VALUE_LENGTH)}
        </MessageValue>
      ) : (
        'your Excel file'
      )}
    </>
  )
}

export default TableName
