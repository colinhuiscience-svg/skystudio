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
  expectedRevisionId?: number | null;
};
export type PublishResult = { articleId: number; coins: number };
export type DraftRevision = {
  id: number;
  title: string;
  abstract?: string | null;
  body: string;
  focus: string;
  tags: string | null;
};
export type DraftRevisionTracking = {
  baseline: DraftInput;
  expectedRevisionId?: number | null;
  readLatest: (id: number) => Promise<DraftRevision | null>;
  isPublished?: (id: number) => Promise<boolean>;
};

export function hasDraftError(error: unknown, code: string) {
  return error instanceof Error && error.message === code;
}

function snapshotOf(input: DraftInput): DraftInput {
  return { ...input, tags: [...input.tags] };
}
function matchesRevision(input: DraftInput, revision: DraftRevision) {
  // Match the existing DB draft normalization, including cleared titles.
  return (
    revision.title === (input.title || "Untitled research note") &&
    (revision.abstract || "") === (input.abstract || "") &&
    revision.body === input.body &&
    revision.focus === input.focus &&
    (revision.tags || "[]") === JSON.stringify(input.tags)
  );
}

/** One queue for autosave, explicit save and publication reconciliation. */
export class DraftSession {
  id?: number;
  readonly clientDraftId: string;
  private tail: Promise<unknown> = Promise.resolve();
  private published = false;
  private publishTask: Promise<PublishResult> | null = null;
  private pendingPublication: PersistedDraftInput | null = null;
  private revisionId?: number | null;
  private revisionBaseline?: DraftInput;
  private persistedSnapshot: DraftInput | null = null;
  get needsPublishConfirmation() {
    return Boolean(this.pendingPublication && !this.published);
  }
  get expectedRevisionId() {
    return this.revisionId;
  }
  get persistedDraft(): PersistedDraftInput | null {
    return this.persistedSnapshot
      ? { ...snapshotOf(this.persistedSnapshot), id: this.id,
          clientDraftId: this.clientDraftId, expectedRevisionId: this.revisionId }
      : null;
  }
  constructor(
    private readonly persist: (input: PersistedDraftInput) => Promise<number>,
    private readonly publishDraft: (
      input: PersistedDraftInput
    ) => Promise<PublishResult>,
    id?: number,
    clientDraftId: string = crypto.randomUUID(),
    private readonly revisions?: DraftRevisionTracking
  ) {
    this.id = id;
    this.clientDraftId = clientDraftId;
    this.revisionId = revisions
      ? id ? revisions.expectedRevisionId : null
      : undefined;
    this.revisionBaseline = revisions && snapshotOf(revisions.baseline);
  }
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.catch(() => undefined).then(work);
    this.tail = result;
    return result;
  }
  private async readRevisionBase() {
    if (!this.revisions || !this.id) return;
    const revision = await this.revisions.readLatest(this.id);
    if (revision && !matchesRevision(this.revisionBaseline!, revision))
      throw new Error("DRAFT_CONFLICT");
    this.revisionId = revision?.id ?? null;
  }
  private async persistSnapshot(snapshot: DraftInput) {
    if (this.revisions && this.id && this.revisionId === undefined)
      await this.readRevisionBase();
    const id = await this.persist({
      ...snapshotOf(snapshot),
      id: this.id,
      clientDraftId: this.clientDraftId,
      ...(this.revisionId !== undefined
        ? { expectedRevisionId: this.revisionId }
        : {}),
    });
    this.id = id;
    this.persistedSnapshot = snapshotOf(snapshot);
    if (this.revisions) {
      // Never blindly adopt another editor's latest revision after our save.
      // A failed read leaves the last persisted content as the comparison base.
      this.revisionBaseline = snapshotOf(snapshot);
      this.revisionId = undefined;
      await this.readRevisionBase();
    }
    return id;
  }
  private publicationSnapshot(snapshot: DraftInput): PersistedDraftInput {
    return { ...snapshotOf(snapshot), id: this.id,
      clientDraftId: this.clientDraftId,
      ...(this.revisionId !== undefined
        ? { expectedRevisionId: this.revisionId }
        : {}) };
  }
  private async isAlreadyPublished() {
    return Boolean(this.id && this.revisions?.isPublished &&
      await this.revisions.isPublished(this.id));
  }
  recoverPublication(): Promise<boolean> {
    return this.enqueue(async () => {
      if (this.published) return false;
      if (this.pendingPublication) return true;
      if (!await this.isAlreadyPublished()) return false;
      this.pendingPublication = this.publicationSnapshot(this.revisionBaseline!);
      return true;
    });
  }
  save(input: DraftInput): Promise<number> {
    const snapshot = snapshotOf(input);
    return this.enqueue(async () => {
      if (this.published) throw new Error("ARTICLE_ALREADY_PUBLISHED");
      if (this.pendingPublication)
        throw new Error("PUBLICATION_CONFIRMATION_REQUIRED");
      try {
        return await this.persistSnapshot(snapshot);
      } catch (error) {
        if (hasDraftError(error, "ARTICLE_ALREADY_PUBLISHED"))
          this.pendingPublication = this.publicationSnapshot(snapshot);
        throw error;
      }
    });
  }
  publish(input: DraftInput): Promise<PublishResult> {
    if (this.publishTask) return this.publishTask;
    const snapshot = snapshotOf(input);
    this.publishTask = this.enqueue(async () => {
      if (this.published) throw new Error("ARTICLE_ALREADY_PUBLISHED");
      if (!this.pendingPublication) {
        try {
          await this.persistSnapshot(snapshot);
        } catch (error) {
          // This owned-identity server result proves publication already exists.
          // Reconcile via publish's immutable acknowledgement path, never create
          // a replacement draft or swallow an ordinary failed final save.
          if (!hasDraftError(error, "ARTICLE_ALREADY_PUBLISHED")) {
            if (!hasDraftError(error, "DRAFT_CONFLICT") ||
                !await this.isAlreadyPublished()) throw error;
          }
        }
        this.pendingPublication = this.publicationSnapshot(snapshot);
      }
      const result = await this.publishDraft(
        { ...this.pendingPublication, tags: [...this.pendingPublication.tags] }
      );
      this.published = true;
      this.pendingPublication = null;
      return result;
    });
    const task = this.publishTask;
    task.catch(error => {
      if (!this.published) {
        this.publishTask = null;
        // This explicit server rejection means no publication was committed.
        if (hasDraftError(error, "INSUFFICIENT_COINS") ||
            hasDraftError(error, "DRAFT_CONFLICT"))
          this.pendingPublication = null;
      }
    });
    return task;
  }
}
