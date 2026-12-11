export const wait = async (milliseconds: number) => {
  await new Promise((resolve) => setTimeout(resolve, milliseconds))
}
