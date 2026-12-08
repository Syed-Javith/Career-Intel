/**
 * An ingestion failure the user can act on (scanned PDF, empty text). The
 * message is shown in the UI as is, and the job is not retried.
 */
export class IngestError extends Error {
  constructor(readonly userMessage: string) {
    super(userMessage);
    this.name = 'IngestError';
  }
}
