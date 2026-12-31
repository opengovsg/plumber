import { MessageValue } from '@/components/FlowStepTestController/GuidingMessage'

/** The most rows that Tiles and Excel return from one search. */
const MAX_ROWS_FOUND = 500

const RowCount = ({ count }: { count: number }): JSX.Element => (
  <>
    {count >= MAX_ROWS_FOUND && 'the first '}
    <MessageValue>{count}</MessageValue> {count === 1 ? 'row' : 'rows'}
  </>
)

export default RowCount
