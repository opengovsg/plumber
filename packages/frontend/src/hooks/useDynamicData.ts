import { useQuery } from '@apollo/client'
import type { IField, IFieldDropdownSource } from '@plumber/types'
import { get, set } from 'lodash'
import { useEffect, useMemo } from 'react'
import { useFormContext } from 'react-hook-form'
import type { FieldValues } from 'react-hook-form'

import { GET_DYNAMIC_DATA } from '@/graphql/queries/get-dynamic-data'

/**
 * Map of field path -> argument name
 */
type WatchedFormFields = ReadonlyMap<string, string>

const processArguments = (
  args: IFieldDropdownSource['arguments'],
): {
  nonFormFieldArgs: Readonly<Record<string, string>>
  watchedFormFields: WatchedFormFields
} => {
  const nonFormFieldArgs: Record<string, string> = Object.create(null)
  const watchedFormFields = new Map()

  for (const arg of args) {
    const { name, value } = arg

    const isVariable = value.startsWith('{') && value.endsWith('}')

    if (isVariable) {
      const fieldPath = value.slice(1, -1)
      watchedFormFields.set(fieldPath, name)
    } else {
      nonFormFieldArgs[name] = value
    }
  }

  return { nonFormFieldArgs, watchedFormFields }
}

const getWatchedFormFieldValues = (
  watchedFormFields: WatchedFormFields,
  formFieldValues: FieldValues,
): Readonly<Record<string, string>> => {
  const result: Record<string, string> = Object.create(null)

  for (const [fieldPath, argumentName] of watchedFormFields.entries()) {
    const value = get(formFieldValues, fieldPath)

    if (value) {
      set(result, argumentName, value)
    }
  }

  return result
}

/**
 * Fetch the dynamic data for the given step.
 * This hook must be within a react-hook-form context.
 *
 * @param stepId - the id of the step
 * @param schema - the field that needs the dynamic data
 * @param fieldName - the form field holding the selected option. Pass null
 *   when only probing options, so nothing is written to the form when the
 *   source arguments change.
 */
const useDynamicData = (
  stepId: string | undefined,
  schema: IField,
  fieldName: string | null,
) => {
  const { getValues, watch, setValue } = useFormContext()

  const { nonFormFieldArgs, watchedFormFields } = useMemo(() => {
    if (schema.type !== 'dropdown' || !schema.source) {
      return {
        nonFormFieldArgs: {},
        watchedFormFields: new Map(),
      }
    }

    return processArguments(schema.source.arguments)
  }, [schema])

  const watchedFormFieldValues = useMemo(
    () => getWatchedFormFieldValues(watchedFormFields, getValues()),
    [
      watchedFormFields,
      // We depend on getValues instead of its result, because we don't want to
      // re-query each time a form value changes. Instead, we use watch (below)
      // on the fields we're interested in.
      getValues,
    ],
  )

  const watchedFieldPaths = useMemo(
    () => [...watchedFormFields.keys()],
    [watchedFormFields],
  )

  const missingSourceArguments = watch(watchedFieldPaths).some(
    (value) => value === null || value === undefined || value === '',
  )

  const shouldSkipQuery =
    !stepId || schema.type !== 'dropdown' || !schema.source

  const { called, data, error, loading, refetch } = useQuery(GET_DYNAMIC_DATA, {
    variables: {
      stepId,
      ...nonFormFieldArgs,
      ...watchedFormFieldValues,
    },
    skip: shouldSkipQuery,
    notifyOnNetworkStatusChange: true,
    fetchPolicy: 'cache-first',
    nextFetchPolicy: 'cache-only',
  })

  // Refetch if any of our watched form fields changes.
  useEffect(() => {
    if (watchedFormFields.size === 0) {
      return
    }

    const watchSubscription = watch(
      (newFieldValues, { name: fieldPath, type }) => {
        if (
          !fieldPath ||
          !type ||
          type !== 'change' ||
          !watchedFormFields.has(fieldPath)
        ) {
          return
        }

        // we set the field to null if the parameter(s) to dynamic data query have changed
        // resetField function resets it to the last saved value which is wrong
        if (fieldName !== null) {
          setValue(fieldName, null)
        }

        const parametersToRefetch = getWatchedFormFieldValues(
          watchedFormFields,
          newFieldValues,
        )

        // We check that there are no null/undefined values in the parameters,
        for (const [_, fieldPath] of watchedFormFields.entries()) {
          const value = get(parametersToRefetch, fieldPath)

          if (value == null) {
            // not all values are present, so we don't refetch
            return
          }
        }

        refetch(parametersToRefetch)
      },
    )

    return () => watchSubscription.unsubscribe()
  }, [fieldName, refetch, setValue, watch, watchedFormFields])

  return {
    called,
    data: data?.getDynamicData,
    error,
    loading,
    missingSourceArguments,
    refetch,
  }
}

export default useDynamicData
