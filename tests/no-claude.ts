/** Takes the place of Claude Code. Only looking whether somebody is signed in starts the real one, and cutting it off when a test ends can sign out whoever runs the tests. */
export const noClaude = () => {
  const no = () => { throw new Error('No test starts Claude Code with the sign-in of this computer') }
  return { accountInfo: async () => no(), close() {}, async *[Symbol.asyncIterator]() { no() } } as never
}
