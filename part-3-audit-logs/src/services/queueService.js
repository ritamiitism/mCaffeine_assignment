/**
 * Asynchronous event processing queue with retry/backoff and Dead-Letter Queue (DLQ).
 * Designed behind a clean interface so production deployments can swap in BullMQ/Redis or SQS.
 */
export function createProcessingQueue({
  maxRetries = 3,
  baseDelayMs = 25,
  logger,
  onDeadLetter,
}) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function enqueue(jobMeta, handler) {
    let lastError = null;

    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        const result = await handler(attempt);
        return { ok: true, attempts: attempt, result };
      } catch (err) {
        lastError = err;
        logger?.warn('Event processing attempt failed', {
          jobId: jobMeta.deliveryId,
          attempt,
          maxRetries,
          error: err.message,
        });

        if (attempt < maxRetries) {
          await sleep(baseDelayMs * 2 ** (attempt - 1));
        }
      }
    }

    logger?.error('Event moved to Dead-Letter Queue after exhausting retries', {
      jobId: jobMeta.deliveryId,
      topic: jobMeta.topic,
      error: lastError?.message,
    });

    if (onDeadLetter) {
      await onDeadLetter({
        ...jobMeta,
        attempts: maxRetries,
        errorMessage: lastError?.message || 'Unknown processing failure',
      });
    }

    return { ok: false, attempts: maxRetries, error: lastError };
  }

  return { enqueue };
}
