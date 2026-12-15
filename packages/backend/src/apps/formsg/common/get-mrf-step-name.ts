/**
 * Shared so `get_form_schema` shows the same stage names Plumber gives the
 * MRF steps it creates.
 */
export const getMrfStepName = (
  stepName: string | undefined,
  index: number,
): string => (stepName ? stepName.trim() : `MRF Step ${index + 1}`)
