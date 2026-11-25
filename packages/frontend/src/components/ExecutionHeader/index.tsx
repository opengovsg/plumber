import { Flex, Icon, Link, Stack, Text } from '@chakra-ui/react'
import { Button } from '@opengovsg/design-system-react'
import type { IExecution } from '@plumber/types'
import { DateTime } from 'luxon'
import type { ReactElement } from 'react'
import { Fragment, useCallback } from 'react'
import { BiChevronLeft } from 'react-icons/bi'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { TOP_NAV_HEIGHT } from '@/config/layout'
import * as URLS from '@/config/urls'

import { StatusType } from '../ExecutionStatusMenu'

interface ExecutionHeaderProps {
  execution: IExecution
}

const isValidPage = (value: string | null): boolean => /^\d+$/.test(value || '')

const isValidStatus = (value: string | null): boolean =>
  Object.values(StatusType).includes(value as StatusType) &&
  value !== StatusType.Empty

const buildBackUrl = (
  baseUrl: string,
  params: Record<string, string | null>,
) => {
  const validParams = Object.entries(params)
    .filter(([key, value]) => {
      if (!value) {
        return false
      }

      switch (key) {
        case 'page': {
          return isValidPage(value)
        }

        case 'status': {
          return isValidStatus(value)
        }

        default: {
          return false
        }
      }
    })
    .reduce((acc, [key, value]) => {
      acc.append(key, value || '')

      return acc
    }, new URLSearchParams())

  return validParams.toString() ? `${baseUrl}?${validParams}` : baseUrl
}

function ExecutionName(props: Pick<IExecution['flow'], 'name' | 'id'>) {
  const { id, name } = props
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const backToPage = searchParams.get('backToPage')
  const backToStatus = searchParams.get('backToStatus')

  const handleBack = useCallback(() => {
    const baseUrl = URLS.EXECUTIONS_FOR_FLOW(id)

    const backUrl = buildBackUrl(baseUrl, {
      page: backToPage,
      status: backToStatus,
    })

    navigate(backUrl)
  }, [navigate, id, backToPage, backToStatus])

  return (
    <Flex gap={2} alignItems="center" ml="-7px">
      <Button as={Link} variant="link" onClick={handleBack}>
        <Icon boxSize={6} color="base.content.default" as={BiChevronLeft} />
      </Button>
      <Text textStyle="h4">{name}</Text>
    </Flex>
  )
}

function ExecutionId(props: Pick<IExecution, 'id'>) {
  return (
    <Flex>
      <Text textStyle="subhead-1">
        Execution ID:{' '}
        <Text as="span" textStyle="body-1">
          {props.id}
        </Text>
      </Text>
    </Flex>
  )
}

function ExecutionDate(props: Pick<IExecution, 'createdAt'>) {
  const createdAt = DateTime.fromMillis(Number.parseInt(props.createdAt, 10))

  return (
    <Text textStyle="body-1">
      {createdAt.toLocaleString(DateTime.DATETIME_MED_WITH_SECONDS)}
    </Text>
  )
}

export default function ExecutionHeader(
  props: ExecutionHeaderProps,
): ReactElement {
  const { execution } = props
  const { flow } = execution

  if (!execution) {
    return <Fragment />
  }

  return (
    <Stack direction="column">
      <Stack
        direction={{ base: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems="center"
        minH={TOP_NAV_HEIGHT}
      >
        <ExecutionName name={flow.name} id={flow.id} />
        <ExecutionId id={execution.id} />
      </Stack>

      <Stack direction="row" justifyContent="flex-end">
        <ExecutionDate createdAt={execution.createdAt} />
      </Stack>
    </Stack>
  )
}
