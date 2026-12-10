import HelpTooltip from '@/components/HelpTooltip'

const EXPLANATION =
  'Data is information from earlier steps, like a name or email. It fills in automatically when the pipe runs.'

export default function VariablesExplainer(): JSX.Element {
  return (
    <HelpTooltip
      label={EXPLANATION}
      ariaLabel="How data from earlier steps works"
    />
  )
}
