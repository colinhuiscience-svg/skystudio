const messages: Record<string, string> = {
  STORAGE_LIMIT_REACHED:
    "Your account has reached a storage safety limit. Your existing work is unchanged and unsaved edits remain in this tab. Download a copy and contact colinbearrr@icloud.com before adding more work. Upgrading a plan does not remove this safety limit.",
  WRITE_RATE_LIMITED:
    "Too many changes were submitted in a short time. Your existing work is unchanged and unsaved edits remain in this tab. Wait a few minutes, then retry manually; do not keep pressing Save.",
  STORAGE_CHECK_UNAVAILABLE:
    "Storage availability could not be checked. Your unsaved edits remain in this tab. Download a copy or wait for the connection to recover before retrying manually.",
};

// Exact public codes only: never surface arbitrary driver/provider text or
// mistake an ambiguous network failure for a confirmed no-write result.
export function storageErrorMessage(error: unknown): string | null {
  const value =
    typeof error === "string"
      ? error
      : error &&
          typeof error === "object" &&
          "message" in error &&
          typeof error.message === "string"
        ? error.message
        : "";
  return Object.prototype.hasOwnProperty.call(messages, value)
    ? messages[value]
    : null;
}

export function isStorageDenial(error: unknown): boolean {
  const value =
    typeof error === "string"
      ? error
      : error &&
          typeof error === "object" &&
          "message" in error &&
          typeof error.message === "string"
        ? error.message
        : "";
  return value === "STORAGE_LIMIT_REACHED" || value === "WRITE_RATE_LIMITED";
}
