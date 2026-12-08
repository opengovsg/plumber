import '@plumber/types'

// pg parses timestamptz columns into Date, so model-backed timestamps are Date on the backend.
declare module '@plumber/types' {
  interface ITimestampOverride {
    value: Date
  }
}
