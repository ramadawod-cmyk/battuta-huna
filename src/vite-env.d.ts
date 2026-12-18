/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_VIATOR_PID?: string;
  readonly VITE_GEOAPIFY_KEY?: string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_SUPPORT_WHATSAPP?: string;
  readonly VITE_SUPPORT_EMAIL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
