export type DraftInput = {
  title: string;
  abstract?: string;
  body: string;
  focus: string;
  tags: string[];
};
export type PersistedDraftInput = DraftInput & {
  id?: number;
  clientDraftId: string;
};
export type PublishResult = { articleId: number; coins: number };

/** One queue for autosave, explicit save and publication reconciliation. */
export class DraftSession {
  id?: number;
  readonly clientDraftId: string;
  private tail: Promise<unknown> = Promise.resolve();
  private published = false;
  private publishTask: Promise<PublishResult> | null = null;
  private pendingPublication: PersistedDraftInput | null = null;
  get needsPublishConfirmation() {
    return Boolean(this.pendingPublication && !this.published);
  }
  constructor(
    private readonly persist: (input: PersistedDraftInput) => Promise<number>,
    private readonly publishDraft: (
      input: PersistedDraftInput
    ) => Promise<PublishResult>,
    id?: number,
    clientDraftId: string = crypto.randomUUID()
  ) {
    this.id = id;
    this.clientDraftId = clientDraftId;
  }
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.catch(() => undefined).then(work);
    this.tail = result;
    return result;
  }
  save(input: DraftInput): Promise<number> {
    const snapshot = { ...input, tags: [...input.tags] };
    return this.enqueue(async () => {
      if (this.published) throw new Error("ARTICLE_ALREADY_PUBLISHED");
      if (this.pendingPublication)
        throw new Error("PUBLICATION_CONFIRMATION_REQUIRED");
      const id = await this.persist({
        ...snapshot,
        id: this.id,
        clientDraftId: this.clientDraftId,
      });
      this.id = id;
      return id;
    });
  }
  publish(input: DraftInput): Promise<PublishResult> {
    if (this.publishTask) return this.publishTask;
    const snapshot = { ...input, tags: [...input.tags] };
    this.publishTask = this.enqueue(async () => {
      if (this.published) throw new Error("ARTICLE_ALREADY_PUBLISHED");
      if (!this.pendingPublication) {
        this.id = await this.persist({
          ...snapshot,
          id: this.id,
          clientDraftId: this.clientDraftId,
        });
        this.pendingPublication = {
          ...snapshot,
          id: this.id,
          clientDraftId: this.clientDraftId,
        };
      }
      const result = await this.publishDraft(this.pendingPublication);
      this.published = true;
      this.pendingPublication = null;
      return result;
    });
    const task = this.publishTask;
    task.catch(error => {
      if (!this.published) {
        this.publishTask = null;
        // This explicit server rejection means no publication was committed.
        if (
          error instanceof Error &&
          error.message.includes("INSUFFICIENT_COINS")
        )
          this.pendingPublication = null;
      }
    });
    return task;
  }
}
