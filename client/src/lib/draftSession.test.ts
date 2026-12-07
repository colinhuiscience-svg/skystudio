import { describe, expect, it, vi } from "vitest";
import { DraftSession } from "./draftSession";
const input = {
  title: "Solar observations",
  abstract: "",
  body: "My observations",
  focus: "Energy",
  tags: [],
};
describe("draft save session", () => {
  it("captures the first returned ID for repeated autosaves and publication", async () => {
    const save = vi.fn().mockResolvedValue(42);
    const publish = vi.fn().mockResolvedValue({ articleId: 42, coins: 9 });
    const session = new DraftSession(
      save,
      publish,
      undefined,
      "test-draft-key"
    );
    await Promise.all([
      session.save(input),
      session.save({ ...input, body: "Latest notes" }),
    ]);
    await session.publish({ ...input, body: "Final notes" });
    expect(save.mock.calls.map(call => call[0].id)).toEqual([
      undefined,
      42,
      42,
    ]);
    expect(
      save.mock.calls.every(call => call[0].clientDraftId === "test-draft-key")
    ).toBe(true);
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ id: 42, body: "Final notes" })
    );
  });
  it("does not publish until the final save succeeds", async () => {
    const save = vi.fn().mockRejectedValue(new Error("Connection lost"));
    const publish = vi.fn();
    const session = new DraftSession(save, publish, 7, "test-draft-key");
    await expect(session.publish(input)).rejects.toThrow("Connection lost");
    expect(publish).not.toHaveBeenCalled();
    save.mockResolvedValue(7);
    await session.save(input);
    expect(session.id).toBe(7);
  });
  it("serializes slow autosave and manual publish without overlapping writes", async () => {
    let finish!: (id: number) => void;
    const save = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<number>(resolve => {
            finish = resolve;
          })
      )
      .mockResolvedValue(21);
    const publish = vi.fn().mockResolvedValue({ articleId: 21, coins: 9 });
    const session = new DraftSession(
      save,
      publish,
      undefined,
      "test-draft-key"
    );
    const first = session.save(input);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const final = session.publish({ ...input, body: "Most recent text" });
    expect(save).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
    finish(21);
    await Promise.all([first, final]);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0].id).toBe(21);
  });
  it("reconciles a lost publication acknowledgement without saving a published article", async () => {
    let committed = false;
    const save = vi.fn().mockImplementation(async () => {
      if (committed) throw new Error("ARTICLE_ALREADY_PUBLISHED");
      return 73;
    });
    const publish = vi
      .fn()
      .mockImplementationOnce(async () => {
        committed = true;
        throw new Error("Response lost after commit");
      })
      .mockResolvedValue({ articleId: 73, coins: 0 });
    const session = new DraftSession(
      save,
      publish,
      undefined,
      "test-draft-key"
    );
    await expect(session.publish(input)).rejects.toThrow("Response lost");
    await expect(session.publish(input)).resolves.toEqual({
      articleId: 73,
      coins: 0,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1][0]).toEqual(publish.mock.calls[0][0]);
  });
  it("pins the approved publication snapshot and prevents saving until it is reconciled", async () => {
    const save = vi.fn().mockResolvedValue(83);
    const publish = vi
      .fn()
      .mockRejectedValueOnce(new Error("Lost acknowledgement"))
      .mockResolvedValue({ articleId: 83, coins: 0 });
    const session = new DraftSession(
      save,
      publish,
      undefined,
      "pinned-draft-key"
    );
    const approved = { ...input, tags: ["evidence"] };
    await expect(session.publish(approved)).rejects.toThrow(
      "Lost acknowledgement"
    );
    expect(session.needsPublishConfirmation).toBe(true);
    approved.tags.push("later edit");
    await expect(
      session.save({ ...input, body: "Unapproved new content" })
    ).rejects.toThrow("PUBLICATION_CONFIRMATION_REQUIRED");
    await session.publish({
      ...input,
      body: "Unapproved new content",
      tags: ["different"],
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[1][0]).toEqual(
      expect.objectContaining({ body: input.body, tags: ["evidence"] })
    );
    expect(session.needsPublishConfirmation).toBe(false);
  });
  it("leaves a definitively rejected insufficient-coin draft editable", async () => {
    const save = vi.fn().mockResolvedValue(92);
    const publish = vi.fn().mockRejectedValue(new Error("INSUFFICIENT_COINS"));
    const session = new DraftSession(
      save,
      publish,
      undefined,
      "no-coins-draft-key"
    );
    await expect(session.publish(input)).rejects.toThrow("INSUFFICIENT_COINS");
    expect(session.needsPublishConfirmation).toBe(false);
    await session.save({ ...input, body: "Still private" });
    expect(save).toHaveBeenCalledTimes(2);
  });
});
