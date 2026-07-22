/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" in the hosted UI-preview build; unset for normal local use. */
  readonly VITE_DEMO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
