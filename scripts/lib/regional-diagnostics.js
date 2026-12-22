import { PngError } from './png.js';

// Never log raw error codes, messages, request paths or response bodies.
const networkCodes = new Map([
  ['UND_ERR_CONNECT_TIMEOUT', 'CONNECT_TIMEOUT'],
  ['UND_ERR_HEADERS_TIMEOUT', 'HEADERS_TIMEOUT'],
  ['UND_ERR_BODY_TIMEOUT', 'BODY_TIMEOUT'],
  ['ETIMEDOUT', 'TIMEOUT'],
  ['EAI_AGAIN', 'DNS_TEMPORARY'],
  ['ENOTFOUND', 'DNS_NOT_FOUND'],
  ['ECONNRESET', 'CONNECTION_RESET'],
  ['ECONNREFUSED', 'CONNECTION_REFUSED'],
  ['ENETUNREACH', 'NETWORK_UNREACHABLE'],
  ['EHOSTUNREACH', 'NETWORK_UNREACHABLE'],
  ['EPIPE', 'CONNECTION_RESET'],
  ['UND_ERR_SOCKET', 'CONNECTION_RESET'],
  ['CERT_HAS_EXPIRED', 'TLS_ERROR'],
  ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'TLS_ERROR'],
  ['ERR_TLS_CERT_ALTNAME_INVALID', 'TLS_ERROR'],
]);
const timeouts = new Set(['CONNECT_TIMEOUT', 'HEADERS_TIMEOUT', 'BODY_TIMEOUT', 'TIMEOUT']);
const transient = new Set([
  ...timeouts, 'DNS_TEMPORARY',
  'CONNECTION_RESET', 'CONNECTION_REFUSED', 'NETWORK_UNREACHABLE',
  'HTTP_408', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504',
]);
const pngCodes = new Set(['INVALID_PNG_SIZE', 'INVALID_PNG_SIGNATURE', 'INCOMPLETE_PNG', 'INVALID_PNG_FORMAT']);

export function failureCode(error, fallback) {
  if (error instanceof PngError && pngCodes.has(error.code)) return error.code;
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'TIMEOUT';
  return networkCodes.get(error?.cause?.code ?? error?.code) ?? fallback;
}

export function isTimeout(code) {
  return timeouts.has(code);
}

export function isTransient(code) {
  return transient.has(code);
}

export function responseCode(status) {
  if (!Number.isInteger(status) || status < 100 || status > 599) return 'INVALID_RESPONSE';
  return status === 200 ? 'OK' : 'HTTP_' + status;
}

export function logDiagnostic({ region, stage, route, attempt, started, code, status, bytes }) {
  const duration = Math.round(performance.now() - started);
  const fields = [region, stage, route, attempt, code, duration + 'ms'].filter(Boolean);
  if (Number.isInteger(status) && status >= 100 && status <= 599) fields.push('status=' + status);
  if (Number.isSafeInteger(bytes)) fields.push('bytes=' + bytes);
  const record = fields.join(' | ');
  if (code === 'OK') console.log('[INFO] ' + record);
  else console.warn('[WARN] ' + record);
}
