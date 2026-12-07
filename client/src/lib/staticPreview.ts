// GitHub Pages serves static files only; the normal Manus app keeps full behavior.
export const IS_STATIC_PREVIEW =
  import.meta.env.VITE_SKY_STATIC_PREVIEW === "true";
