import HelpTooltip from '@/components/HelpTooltip'

const EXPLANATION =
  'Variables are details from earlier steps, like a name or email. They fill in automatically when the pipe runs.'

export default function VariablesExplainer(): JSX.Element {
  return <HelpTooltip label={EXPLANATION} ariaLabel="How variables work" />
}
