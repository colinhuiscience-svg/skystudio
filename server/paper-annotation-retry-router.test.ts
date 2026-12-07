import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addPaperAnnotationOnce: vi.fn(),
  addPaperAnnotation: vi.fn(),
  removePaperAnnotation: vi.fn(),
  deletePaperAnnotation: vi.fn(),
  annotationRetryReady: vi.fn(),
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
const operationId = "123e4567-e89b-42d3-a456-426614174000";
const input = {
  paperId: 42,
  operationId,
  quote: "  evidence  ",
  color: "yellow" as const,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.addPaperAnnotationOnce.mockResolvedValue({ status: "saved", id: 7 });
  mocks.addPaperAnnotation.mockResolvedValue(8);
  mocks.removePaperAnnotation.mockResolvedValue({ status: "removed" });
  mocks.deletePaperAnnotation.mockResolvedValue({ success: true });
  mocks.annotationRetryReady.mockResolvedValue({ ready: true });
});

describe("annotation retry API contract", () => {
  it("passes canonical UUID and legacy-normalized fields to the separate endpoint", async () => {
    expect(await caller().research.annotateOnce(input)).toEqual({
      status: "saved",
      id: 7,
    });
    expect(mocks.addPaperAnnotationOnce).toHaveBeenCalledWith(1, 42, {
      ...input,
      quote: "evidence",
      style: "highlight",
    });
    expect(mocks.addPaperAnnotation).not.toHaveBeenCalled();
  });

  it("passes optional style and note and returns deleted replay results intact", async () => {
    mocks.addPaperAnnotationOnce.mockResolvedValue({
      status: "deleted",
      id: 7,
    });
    expect(
      await caller().research.annotateOnce({
        ...input,
        color: "green",
        style: "underline",
        note: "a note",
      })
    ).toEqual({ status: "deleted", id: 7 });
    expect(mocks.addPaperAnnotationOnce).toHaveBeenCalledWith(1, 42, {
      ...input,
      quote: "evidence",
      color: "green",
      style: "underline",
      note: "a note",
    });
  });

  it.each([
    undefined,
    "",
    operationId.toUpperCase(),
    "not-a-uuid",
    "123e4567-e89b-02d3-a456-426614174000",
    "123e4567-e89b-42d3-0456-426614174000",
  ])("rejects invalid or noncanonical UUID %s", async bad => {
    await expect(
      caller().research.annotateOnce({ ...input, operationId: bad } as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.addPaperAnnotationOnce).not.toHaveBeenCalled();
  });

  it("applies existing annotation validation to all other fields", async () => {
    for (const change of [
      { paperId: 0 },
      { paperId: -1 },
      { quote: "   " },
      { quote: "x".repeat(5001) },
      { color: "red" },
      { style: "strike" },
      { note: "x".repeat(1001) },
      { note: null },
    ]) {
      await expect(
        caller().research.annotateOnce({ ...input, ...change } as never)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(mocks.addPaperAnnotationOnce).not.toHaveBeenCalled();
  });

  it("returns explicit conflicts and allocation failures without recasting other errors", async () => {
    mocks.addPaperAnnotationOnce.mockRejectedValueOnce(
      new Error("ANNOTATION_OPERATION_CONFLICT")
    );
    await expect(caller().research.annotateOnce(input)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "ANNOTATION_OPERATION_CONFLICT",
    });
    mocks.addPaperAnnotationOnce.mockRejectedValueOnce(
      new Error("ANNOTATION_OPERATION_LIMIT")
    );
    await expect(caller().research.annotateOnce(input)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "ANNOTATION_OPERATION_LIMIT",
    });
    mocks.addPaperAnnotationOnce.mockRejectedValueOnce(
      new Error("PAPER_NOT_FOUND")
    );
    await expect(caller().research.annotateOnce(input)).rejects.toThrow(
      "PAPER_NOT_FOUND"
    );
    mocks.addPaperAnnotationOnce.mockRejectedValueOnce(
      new Error("database unavailable")
    );
    await expect(caller().research.annotateOnce(input)).rejects.toThrow(
      "database unavailable"
    );
    expect(mocks.addPaperAnnotation).not.toHaveBeenCalled();
  });

  it("keeps legacy write and delete contracts unchanged", async () => {
    expect(
      await caller().research.annotate({
        paperId: 42,
        quote: " evidence ",
        color: "yellow",
      })
    ).toBe(8);
    expect(mocks.addPaperAnnotation).toHaveBeenCalledWith(1, 42, {
      paperId: 42,
      quote: "evidence",
      color: "yellow",
      style: "highlight",
    });
    expect(await caller().research.deleteAnnotation({ id: 7 })).toEqual({
      success: true,
    });
    expect(mocks.deletePaperAnnotation).toHaveBeenCalledWith(1, 7);
  });

  it("removes idempotently and forwards real errors", async () => {
    expect(await caller().research.removeAnnotation({ id: 7 })).toEqual({
      status: "removed",
    });
    expect(mocks.removePaperAnnotation).toHaveBeenCalledWith(1, 7);
    mocks.removePaperAnnotation.mockResolvedValueOnce({ status: "absent" });
    expect(await caller().research.removeAnnotation({ id: 7 })).toEqual({
      status: "absent",
    });
    mocks.removePaperAnnotation.mockRejectedValueOnce(
      new Error("database failed")
    );
    await expect(caller().research.removeAnnotation({ id: 7 })).rejects.toThrow(
      "database failed"
    );
    await expect(
      caller().research.removeAnnotation({ id: 0 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("returns readiness and propagates probe errors", async () => {
    expect(await caller().research.annotationRetryReady()).toEqual({
      ready: true,
    });
    mocks.annotationRetryReady.mockResolvedValueOnce({ ready: false });
    expect(await caller().research.annotationRetryReady()).toEqual({
      ready: false,
    });
    mocks.annotationRetryReady.mockRejectedValueOnce(
      new Error("database failed")
    );
    await expect(caller().research.annotationRetryReady()).rejects.toThrow(
      "database failed"
    );
  });

  it("requires authentication for all new endpoints", async () => {
    await expect(
      caller(null).research.annotateOnce(input)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller(null).research.removeAnnotation({ id: 7 })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller(null).research.annotationRetryReady()
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.addPaperAnnotationOnce).not.toHaveBeenCalled();
    expect(mocks.removePaperAnnotation).not.toHaveBeenCalled();
    expect(mocks.annotationRetryReady).not.toHaveBeenCalled();
  });
});
