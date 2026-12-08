/** Public product branding only; this is not model validation or provenance proof. */
export const SKY_MODEL_DISPLAY_NAME = "SKY0.1";

/** Keep absent configuration explicit without exposing a backend identifier as a title. */
export function getModelDisplayName(
  configuredModel: string | null | undefined
): string {
  return configuredModel?.trim() ? SKY_MODEL_DISPLAY_NAME : "not configured";
}
