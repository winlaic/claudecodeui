/** Async question persistence uses this coordinator to repair history off the message-page request path. */
export class AsyncQuestionHistoryRecovery {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly completed = new Map<string, string>();

  constructor(private readonly describe: (sessionId: string) => Promise<{ fingerprint: string | null } | null>,
    private readonly reconcile: (sessionId: string) => Promise<boolean>,
    private readonly publish: (sessionId: string) => void) {}

  schedule(sessionId: string): void {
    if (this.pending.has(sessionId)) return;
    const job = Promise.resolve().then(async () => {
      const source = await this.describe(sessionId);
      if (!source || (source.fingerprint !== null && this.completed.get(sessionId) === source.fingerprint)) return;
      if (!await this.reconcile(sessionId)) return;
      if (source.fingerprint !== null) {
        this.completed.delete(sessionId);
        this.completed.set(sessionId, source.fingerprint);
        while (this.completed.size > 256) this.completed.delete(this.completed.keys().next().value!);
      }
      this.publish(sessionId);
    }).catch((error) => console.error('[AsyncQuestionRecovery] History repair failed', { sessionId, error: error instanceof Error ? error.message : String(error) }))
      .finally(() => { this.pending.delete(sessionId); });
    this.pending.set(sessionId, job);
  }
}
