const host = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'localhost';
const protocol =
  typeof window !== 'undefined' && window.location?.protocol === 'https:' ? 'https:' : 'http:';

export const API_BASE_URL =
  (typeof window !== 'undefined' && window.__API_BASE_URL__) || `${protocol}//${host}:3000`;
