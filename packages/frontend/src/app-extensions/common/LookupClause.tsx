import { OPERATOR_PHRASES } from '@/components/FlowStepGroup/helpers/getConditionBlockPreview'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'

export interface LookupFilter {
  /** Undefined when the column's name cannot be found. */
  column: string | undefined
  operator: string
  value: string
}

interface LookupClauseProps {
  filters: LookupFilter[]
  equalsVerb: 'is' | 'was' | 'equals'
  meetVerb: 'meets' | 'meet' | 'met'
}

const getComparison = (
  { operator, value }: LookupFilter,
  equalsVerb: LookupClauseProps['equalsVerb'],
): { phrase: string; value: string | null } | null => {
  if (operator === 'empty') {
    return {
      phrase: equalsVerb === 'was' ? 'was empty' : 'is empty',
      value: null,
    }
  }

  // Lookups match blank text and spaces exactly, but a reader cannot see them.
  // IMPORTANT: a tile cell that was never filled in does not equal blank text,
  // so "is empty" would be wrong here.
  if (value.trim() === '') {
    return null
  }

  return {
    phrase:
      operator === 'equals'
        ? equalsVerb
        : OPERATOR_PHRASES[operator].affirmative,
    value,
  }
}

/** Says which rows a step looked for. Starts with a space, or is empty. */
const LookupClause = ({
  filters,
  equalsVerb,
  meetVerb,
}: LookupClauseProps): JSX.Element | null => {
  // Older tiles skip a condition they do not support instead of failing.
  if (filters.some(({ operator }) => !(operator in OPERATOR_PHRASES))) {
    return null
  }

  if (filters.length > 1) {
    return (
      <>
        {' '}
        that {meetVerb}{' '}
        {filters.length === 2 ? 'both' : `all ${filters.length}`} conditions
      </>
    )
  }

  const [filter] = filters
  const comparison = filter && getComparison(filter, equalsVerb)

  if (!filter?.column || !comparison) {
    return null
  }

  return (
    <>
      {' '}
      where{' '}
      <MessageValue>
        {truncateConditionLabel(filter.column, MAX_VALUE_LENGTH)}
      </MessageValue>{' '}
      {comparison.phrase}
      {comparison.value !== null && (
        <>
          {' '}
          <MessageValue>
            {truncateConditionLabel(comparison.value, MAX_VALUE_LENGTH)}
          </MessageValue>
        </>
      )}
    </>
  )
}

export default LookupClause
