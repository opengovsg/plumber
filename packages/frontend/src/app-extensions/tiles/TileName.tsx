import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'
import useDropdownLabel from '@/hooks/useDropdownLabel'

interface TileNameProps {
  stepId: string
  tableId: string
}

const TileName = ({ stepId, tableId }: TileNameProps): JSX.Element => {
  // A collaborator's list can leave out the pipe owner's tile.
  const name = useDropdownLabel({
    stepId,
    sourceKey: 'listTables',
    value: tableId,
  })

  if (!name) {
    return <>your tile</>
  }

  return (
    <>
      the{' '}
      <MessageValue>
        {truncateConditionLabel(name, MAX_VALUE_LENGTH)}
      </MessageValue>{' '}
      tile
    </>
  )
}

export default TileName
