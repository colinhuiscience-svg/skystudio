import { describe, expect, it } from "vitest";
import { storageErrorMessage, isStorageDenial } from "./storageErrors";

describe("storage safety messages", () => {
  it.each(["STORAGE_LIMIT_REACHED", "WRITE_RATE_LIMITED"])(
    "retains work and requires manual recovery for %s",
    code => {
      expect(isStorageDenial({ message: code })).toBe(true);
      expect(storageErrorMessage({ message: code })).toContain(
        "unsaved edits remain"
      );
    }
  );
  it("does not present a failed capacity lookup as a definitive denial", () => {
    expect(isStorageDenial(new Error("STORAGE_CHECK_UNAVAILABLE"))).toBe(false);
    expect(
      storageErrorMessage(new Error("STORAGE_CHECK_UNAVAILABLE"))
    ).toContain("could not be checked");
  });
  it.each([
    null,
    undefined,
    {},
    new Error("private SQL at db.host"),
    "prefix STORAGE_LIMIT_REACHED",
    { message: 1 },
  ])("never leaks unreviewed messages", error => {
    expect(storageErrorMessage(error)).toBe(null);
    expect(isStorageDenial(error)).toBe(false);
  });
  it("does not suggest buying a plan to remove a safety cap", () => {
    expect(storageErrorMessage("STORAGE_LIMIT_REACHED")).toContain(
      "Upgrading a plan does not remove"
    );
  });
});
