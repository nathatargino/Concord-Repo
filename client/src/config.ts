/**
 * Centralized Application Configuration & Endpoints
 * 
 * Ensures production builds NEVER connect to localhost or mock instances,
 * while allowing local development with .env.development.local.
 */

export const DEFAULT_PROD_SERVER_URL = 'https://concord-repo.onrender.com';
export const DEFAULT_DEV_SERVER_URL = 'http://localhost:3001';

/**
 * The target backend server URL for API requests and WebSockets / Socket.IO.
 * - In PROD (vite build / packaged electron): always connects to the cloud backend.
 * - In DEV (vite dev / electron dev): uses local backend override or localhost:3001.
 */
export const SERVER_URL: string = (() => {
  if (import.meta.env.PROD) {
    return import.meta.env.VITE_PROD_SERVER_URL || DEFAULT_PROD_SERVER_URL;
  }
  return import.meta.env.VITE_SERVER_URL || DEFAULT_DEV_SERVER_URL;
})();

export const SOCKET_URL: string = SERVER_URL;

declare const __APP_WEB_VERSION__: string | undefined;
declare const __APP_PROTOCOL_VERSION__: number | undefined;
declare const __APP_STORE_PRODUCT_ID__: string | undefined;

export const APP_WEB_VERSION: string =
  typeof __APP_WEB_VERSION__ === 'string' && __APP_WEB_VERSION__ ? __APP_WEB_VERSION__ : '1.0.0';
export const APP_PROTOCOL_VERSION: number =
  typeof __APP_PROTOCOL_VERSION__ === 'number' ? __APP_PROTOCOL_VERSION__ : 1;
export const MICROSOFT_STORE_PRODUCT_ID: string =
  typeof __APP_STORE_PRODUCT_ID__ === 'string' && __APP_STORE_PRODUCT_ID__
    ? __APP_STORE_PRODUCT_ID__
    : '9NKKNDB9VNJ9';
export const MICROSOFT_STORE_DEEP_LINK = `ms-windows-store://pdp/?productid=${MICROSOFT_STORE_PRODUCT_ID}`;
export const MICROSOFT_STORE_WEB_URL = `https://apps.microsoft.com/detail/${MICROSOFT_STORE_PRODUCT_ID}`;

console.log('[Concord Config] Active SERVER_URL:', SERVER_URL, '| PROD mode:', import.meta.env.PROD, '| Web v' + APP_WEB_VERSION, '| Protocol v' + APP_PROTOCOL_VERSION);
