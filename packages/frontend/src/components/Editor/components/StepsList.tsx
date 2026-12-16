import { Center, Flex } from '@chakra-ui/react'
import { useCallback, useContext, useMemo } from 'react'

import { buildStepsList } from '@/components/Editor/helpers/steps-utils'
import type {
  ForEachBlock,
  IfThenBlock,
  SingleStep,
} from '@/components/Editor/helpers/steps-utils'
import IfThen from '@/components/FlowStepGroup/Content/IfThen/IfThen'
import PrimarySpinner from '@/components/PrimarySpinner'
import { SortableList } from '@/components/SortableList'
import { EditorContext } from '@/contexts/Editor'
import { MrfContext } from '@/contexts/MrfContext'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'
import { FlowStepGroup } from '@/exports/components'
import type { EditorStep } from '@/graphql/editor-flow'
import { extractBranchesWithSteps } from '@/helpers/toolbox'
import { useIsTriggerFirstPipe } from '@/hooks/useIsTriggerFirstPipe'
import useReorderSteps from '@/hooks/useReorderSteps'

import { EDITOR_RIGHT_DRAWER_WIDTH } from '../constants'
import { editorStyles } from '../styles'
import FlowStepWithAddButton from './FlowStepWithAddButton'

interface StepsListProps {
  isNested?: boolean
}

export const StepsList = ({ isNested }: StepsListProps) => {
  const {
    triggerStep,
    appsWithActions,
    groupingActions,
    actionStepsToDisplay,
  } = useContext(StepsToDisplayContext)

  const { flow, isDrawerOpen, isMobile, readOnly, isEmptyPipe } =
    useContext(EditorContext)
  const hasNoActionSteps = actionStepsToDisplay.length === 0
  // Older drafts with a blank action look the same in both arms, so they are
  // not exposures.
  const isTriggerFirstPipe = useIsTriggerFirstPipe(
    isEmptyPipe && hasNoActionSteps && !readOnly && !isNested,
  )

  const { mrfSteps, mrfApprovalSteps, approvalBranches } =
    useContext(MrfContext)

  const { calculateReorderedSteps, handleReorderUpdate } = useReorderSteps(
    flow.id,
  )

  const handleReorderSteps = useCallback(
    async (reorderedSteps: EditorStep[]) => {
      const allSteps = flow.steps

      const allReorderedSteps = calculateReorderedSteps({
        reorderedSteps,
        allSteps,
        mrfSteps,
        mrfApprovalSteps,
        approvalBranches,
      })

      try {
        await handleReorderUpdate(allReorderedSteps)
      } catch (error) {
        console.error(
          'Error updating step positions:',
          error,
          JSON.stringify(allReorderedSteps),
        )
      }
    },
    [
      flow.steps,
      calculateReorderedSteps,
      mrfSteps,
      mrfApprovalSteps,
      approvalBranches,
      handleReorderUpdate,
    ],
  )

  // The backend re-pins each block's endStepId marker after a reorder, so
  // moving it as one contiguous range needs no marker handling here.
  const handleReorderBlockItems = useCallback(
    async (reordered: { id: string; item: IfThenBlock | SingleStep }[]) => {
      const reorderedSteps = reordered.flatMap(({ item }) =>
        item.type === 'ifThenBlock'
          ? [item.ifThenStep, ...item.children]
          : [item.step],
      )

      await handleReorderSteps(reorderedSteps)
    },
    [handleReorderSteps],
  )

  // groupingActions is null until the apps load. Guard before building the
  // list.
  const blockItems = useMemo(
    () =>
      groupingActions
        ? buildStepsList(actionStepsToDisplay, groupingActions)
        : [],
    [actionStepsToDisplay, groupingActions],
  )

  if (!appsWithActions || !groupingActions) {
    return (
      <Center height="100vh" position="fixed" width="full" top={0} left={0}>
        <PrimarySpinner fontSize="4xl" />
      </Center>
    )
  }

  const leftStepPadding = isDrawerOpen
    ? isMobile
      ? 0
      : {
          base: '1rem',
          lg: '5rem',
        }
    : 0

  const hasExactlyOneEmptyActionStep =
    actionStepsToDisplay.length === 1 && !actionStepsToDisplay[0].appKey

  // Kept for backwards compatibility with pipes created with an empty step.
  // A full-size empty action card drew new users away from setting the
  // trigger first, so the trigger-first arm shows only the + button.
  const shouldShowEmptyAction = !isTriggerFirstPipe && hasNoActionSteps

  const shouldDisableTriggerAddButton =
    hasExactlyOneEmptyActionStep || shouldShowEmptyAction

  // A for-each swallows every later step, so it stays outside the
  // reorderable set and is always last.
  const forEachItem = blockItems.find(
    (item): item is ForEachBlock => item.type === 'forEachBlock',
  )

  const reorderableItems = blockItems.filter(
    (item): item is IfThenBlock | SingleStep => item.type !== 'forEachBlock',
  )

  const sortableBlockItems = reorderableItems.map((item) => ({
    id: item.type === 'ifThenBlock' ? item.ifThenStep.id : item.step.id,
    item,
  }))

  const canReorderBlocks = !readOnly && reorderableItems.length > 1

  const lastReorderableId = sortableBlockItems.at(-1)?.id

  const forEachIndex = forEachItem
    ? actionStepsToDisplay.findIndex(
        (step) => step.id === forEachItem.forEachStep.id,
      )
    : -1

  return (
    <Flex
      {...editorStyles.stepHeaderContainer}
      flex={isDrawerOpen ? (isMobile ? 0 : 1) : undefined}
      px={leftStepPadding}
      maxWidth={`calc(100% - ${
        isDrawerOpen ? EDITOR_RIGHT_DRAWER_WIDTH : '0px'
      })`}
      sx={{
        scrollbarGutter: 'stable',
      }}
    >
      {triggerStep && (
        <FlowStepWithAddButton
          step={triggerStep}
          isLastStep={hasNoActionSteps}
          isNested={isNested}
          allowReorder={false}
          addButtonProps={{
            isHidden: readOnly,
            isDisabled: shouldDisableTriggerAddButton,
            showEmptyAction: shouldShowEmptyAction,
          }}
        />
      )}

      <SortableList
        items={sortableBlockItems}
        onChange={handleReorderBlockItems}
        renderItem={(sortableItem, isOverlay) => {
          const { id, item } = sortableItem
          // A trailing for-each, not a reorderable item, claims the "last
          // step" slot when present.
          const isLast = !forEachItem && id === lastReorderableId

          if (item.type === 'ifThenBlock') {
            return (
              <SortableList.Item id={id} isOverlay={isOverlay ?? false}>
                <IfThen
                  block={item}
                  isLastBlock={isLast}
                  allowReorder={canReorderBlocks}
                />
              </SortableList.Item>
            )
          }

          return (
            <SortableList.Item id={id} isOverlay={isOverlay ?? false}>
              <Flex
                width={isDrawerOpen || isMobile ? '100%' : 'auto'}
                flexDir="column"
                position="relative"
              >
                <FlowStepWithAddButton
                  step={item.step}
                  isLastStep={isLast}
                  isNested={isNested}
                  allowReorder={canReorderBlocks}
                  addButtonProps={{
                    isHidden: readOnly || !!isOverlay,
                    isDisabled: false,
                    showEmptyAction: false,
                  }}
                />
              </Flex>
            </SortableList.Item>
          )
        }}
      />

      {forEachItem && (
        // FlowStepGroup expects branch-shaped grouping, so the for-each's
        // steps get rebuilt into that shape instead of rendered directly.
        <FlowStepGroup
          groupedSteps={extractBranchesWithSteps(
            actionStepsToDisplay.slice(forEachIndex),
            0,
          )}
        />
      )}
    </Flex>
  )
}
