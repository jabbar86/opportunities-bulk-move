// A failure that retrying can't fix (the filter matches too many deals, the
// target stage was deleted). The job is marked failed at once with this
// message instead of being retried with backoff.
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}
