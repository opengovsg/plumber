import { Box, FormControl, RadioGroup, Stack, Text } from '@chakra-ui/react'
import {
  FormErrorMessage,
  FormLabel,
  Radio,
} from '@opengovsg/design-system-react'
import type { IFieldBooleanRadioOptions } from '@plumber/types'
import { useContext } from 'react'
import { Controller, useFormContext } from 'react-hook-form'
import Markdown from 'react-markdown'

import { EditorContext } from '@/contexts/Editor'

interface BooleanRadioProps {
  name: string
  label?: string
  description?: string
  required?: boolean
  defaultValue?: boolean
  options?: IFieldBooleanRadioOptions
}

const convertBooleanToString = (value: boolean | null): string => {
  if (value === null) {
    return ''
  }

  return value ? 'yes' : 'no'
}

const convertStringToBoolean = (value: string): boolean | null => {
  if (value === '') {
    return null
  }

  return value === 'yes'
}

// show no then yes by default
const defaultLabelOptions: IFieldBooleanRadioOptions = [
  {
    label: 'No',
    value: false,
  },
  {
    label: 'Yes',
    value: true,
  },
]

export default function BooleanRadio(props: BooleanRadioProps) {
  const {
    name,
    label,
    required = false,
    defaultValue,
    description,
    options,
  } = props

  const { control } = useFormContext()
  const [firstOption, secondOption] = options ?? defaultLabelOptions
  const { readOnly } = useContext(EditorContext)

  return (
    <Controller
      name={name}
      rules={{ required }}
      control={control}
      defaultValue={defaultValue}
      render={({
        field: { onChange, value },
        fieldState: { isTouched, error },
      }) => {
        const isError = Boolean(isTouched && !!error)

        return (
          <FormControl isInvalid={isError}>
            {label && (
              <FormLabel
                isRequired={required}
                description={
                  description && (
                    <Markdown linkTarget="_blank">{description}</Markdown>
                  )
                }
              >
                {label}
              </FormLabel>
            )}

            <RadioGroup
              onChange={
                (selectedValue) =>
                  !readOnly && onChange(convertStringToBoolean(selectedValue)) // store null in db for backwards compat
              }
              // value will be empty if not provided on backend, null if user did not select
              value={value === '' ? value : convertBooleanToString(value)}
              colorScheme="secondary"
            >
              <Stack spacing={0}>
                <Radio
                  allowDeselect={!required}
                  value={convertBooleanToString(firstOption.value)}
                  pl={3}
                >
                  <Box maxW="600px">
                    {firstOption.label}
                    {firstOption.description && (
                      <Text textStyle="body-2" textColor="base.content.default">
                        {firstOption.description}
                      </Text>
                    )}
                  </Box>
                </Radio>
                <Radio
                  allowDeselect={!required}
                  value={convertBooleanToString(secondOption.value)}
                  pl={3}
                >
                  <Box maxW="600px">
                    {secondOption.label}
                    {secondOption.description && (
                      <Text textStyle="body-2" textColor="base.content.default">
                        {secondOption.description}
                      </Text>
                    )}
                  </Box>
                </Radio>
              </Stack>
            </RadioGroup>

            {isError && <FormErrorMessage>{error?.message}</FormErrorMessage>}
          </FormControl>
        )
      }}
    />
  )
}
