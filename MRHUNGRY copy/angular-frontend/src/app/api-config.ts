const LOCAL_API_BASE_URL = 'http://localhost:5001';
export const TUNNEL_URL = 'https://structural-genesis-perhaps-parks.trycloudflare.com';

const hostname = typeof window === 'undefined' ? 'localhost' : window.location.hostname;
const configuredApiBaseUrl =
  hostname === 'localhost' || hostname === '127.0.0.1'
    ? LOCAL_API_BASE_URL
    : hostname.endsWith('.pages.dev')
      ? TUNNEL_URL
      : window.location.origin;

export const API_BASE_URL = configuredApiBaseUrl.replace(/\/+$/, '');
