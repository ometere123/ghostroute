/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Base URL of the GhostRoute API, with no trailing slash (for example the Cloudflare Worker origin).
   * Leave empty in development so requests go to the Vite dev proxy at /api.
   */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
