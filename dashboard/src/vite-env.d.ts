/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AUTH0_DOMAIN: string;
  readonly VITE_AUTH0_CLIENT_ID: string;
  readonly VITE_AUTH0_AUDIENCE: string;
  readonly VITE_AUTH0_ALLOWED_SUBJECTS: string;
  readonly VITE_API_URL: string;
  readonly VITE_LIVE_USERS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
