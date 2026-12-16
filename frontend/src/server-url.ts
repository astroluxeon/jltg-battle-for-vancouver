export const SERVER_URL = (import.meta.env.VITE_SERVER_URL ?? (import.meta.env.DEV ? 'http://localhost:8080' : ''))
  .replace(/\/$/, '');
