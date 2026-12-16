export const boxStyles = {
  border: '1px solid #ccc',
  borderRadius: '4px',
  padding: '8px 12px',
  cursor: 'pointer',
  display: 'flex',
  justifyContent: 'flex-start',
  alignItems: 'center',
  backgroundColor: 'white',
  '&:hover': {
    borderColor: 'primary.300',
  },
  '&:focus-within': {
    borderColor: 'primary.500',
  },
  minHeight: '46px',
}

export const divWrapperStyles = { minHeight: 40, width: '100%' }

// The field allows up to 50 files, so tags wrap and scroll past about 4 rows.
// IMPORTANT: scroll here, not on boxStyles. The dropdown renders inside that box.
export const tagListStyles = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 1,
  width: '100%',
  maxHeight: '7rem',
  overflowY: 'auto',
} as const

export const noVariablesTextStyles = {
  p: 4,
  opacity: 0.5,
  textStyle: 'body-1',
  color: 'base.content.medium',
}
