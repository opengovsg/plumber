/**
 * The editor, its settings pages, and the executions page for a pipe all have
 * the pipe's id in the path, so moving between them is not leaving the pipe.
 */
export const isStillOnPipe = (pathname: string, flowId: string): boolean =>
  pathname.split('/').includes(flowId)
