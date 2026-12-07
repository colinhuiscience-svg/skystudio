import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveResearchNote: vi.fn(),
  getResearchNoteForEdit: vi.fn(),
}));
vi.mock("./db", () => ({ ...mocks, ACTIVATION_EVENT_SOURCES: ["studio"] }));
vi.mock("./ai", () => ({}));
vi.mock("./beta", () => ({}));
vi.mock("./emailAuth", () => ({}));
vi.mock("./stripe", () => ({ PRODUCTS: {} }));
import { appRouter } from "./routers";

const caller = (user: any = { id: 1, role: "user" }) =>
  appRouter.createCaller({
    user,
    req: { headers: {} } as never,
    res: {} as never,
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.saveResearchNote.mockResolvedValue({
    id: 9,
    userId: 1,
    paperId: 42,
    content: "new",
  });
  mocks.getResearchNoteForEdit.mockResolvedValue({ exists: false });
});

describe("research note API contracts", () => {
  it("leaves the legacy save endpoint unconditional and return shape unchanged", async () => {
    expect(
      await caller().research.saveNote({ paperId: 42, content: "new" })
    ).toEqual({ id: 9, userId: 1, paperId: 42, content: "new" });
    expect(mocks.saveResearchNote).toHaveBeenCalledWith(1, 42, "new");
  });

  it("does not misrepresent an extra field on legacy save as a compare token", async () => {
    await caller().research.saveNote({
      paperId: 42,
      content: "new",
      expectedContent: "old",
    } as never);
    expect(mocks.saveResearchNote).toHaveBeenCalledWith(1, 42, "new");
  });

  it.each([null, "", "old"])(
    "passes required expectation %s to the conditional save",
    async expectedContent => {
      expect(
        await caller().research.saveNoteConditional({
          paperId: 42,
          content: "new",
          expectedContent,
        })
      ).toEqual({ id: 9, userId: 1, paperId: 42, content: "new" });
      expect(mocks.saveResearchNote).toHaveBeenCalledWith(
        1,
        42,
        "new",
        expectedContent
      );
    }
  );

  it("rejects missing, invalid, and overlong expectations before saving", async () => {
    for (const expectedContent of [undefined, 12, "a".repeat(30001)]) {
      await expect(
        caller().research.saveNoteConditional({
          paperId: 42,
          content: "new",
          expectedContent,
        } as never)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(mocks.saveResearchNote).not.toHaveBeenCalled();
  });

  it("reports conditional save conflicts as NOTE_CONFLICT", async () => {
    mocks.saveResearchNote.mockRejectedValue(new Error("NOTE_CONFLICT"));
    await expect(
      caller().research.saveNoteConditional({
        paperId: 42,
        content: "new",
        expectedContent: "old",
      })
    ).rejects.toMatchObject({ code: "CONFLICT", message: "NOTE_CONFLICT" });
  });

  it("does not recast ownership and availability errors as conflicts", async () => {
    mocks.saveResearchNote.mockRejectedValue(new Error("PAPER_NOT_FOUND"));
    await expect(
      caller().research.saveNoteConditional({
        paperId: 42,
        content: "new",
        expectedContent: null,
      })
    ).rejects.toThrow("PAPER_NOT_FOUND");
    mocks.getResearchNoteForEdit.mockRejectedValue(
      new Error("Database is not available")
    );
    await expect(
      caller().research.noteForEdit({ paperId: 42 })
    ).rejects.toThrow("Database is not available");
  });

  it("returns the explicit editable-note state from the owner-checked helper", async () => {
    expect(await caller().research.noteForEdit({ paperId: 42 })).toEqual({
      exists: false,
    });
    expect(mocks.getResearchNoteForEdit).toHaveBeenCalledWith(1, 42);
    mocks.getResearchNoteForEdit.mockResolvedValue({
      exists: true,
      content: "",
    });
    expect(await caller().research.noteForEdit({ paperId: 42 })).toEqual({
      exists: true,
      content: "",
    });
  });

  it("requires authentication for both new endpoints", async () => {
    await expect(
      caller(null).research.noteForEdit({ paperId: 42 })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller(null).research.saveNoteConditional({
        paperId: 42,
        content: "new",
        expectedContent: null,
      })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.getResearchNoteForEdit).not.toHaveBeenCalled();
    expect(mocks.saveResearchNote).not.toHaveBeenCalled();
  });
});
