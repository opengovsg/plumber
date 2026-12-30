import HelpTooltip from '@/components/HelpTooltip'

const EXPLANATION =
  'This could be a form response, a table cell, or a calculation from earlier steps. They fill in automatically when the pipe runs.'

export default function VariablesExplainer(): JSX.Element {
  return (
    <HelpTooltip
      label={EXPLANATION}
      ariaLabel="How information from earlier steps works"
    />
  )
}
