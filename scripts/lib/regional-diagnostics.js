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

// Match only known validation failures. Never interpolate the matched text.
const scheduleCodes = new Map([
  ['Missing queue schedule', 'MISSING_QUEUE_SCHEDULE'],
  ['Invalid queue response', 'INVALID_QUEUE_RESPONSE'],
  ['Missing or duplicate image entry', 'INVALID_IMAGE_ENTRY'],
  ['Unexpected image path', 'INVALID_IMAGE_PATH'],
  ['Missing image revision date', 'MISSING_IMAGE_DATE'],
  ['Incomplete daily schedule', 'INCOMPLETE_DAY'],
  ['Missing schedule date', 'MISSING_DATE'],
  ['Invalid bulletin date', 'INVALID_DATE'],
  ['Ambiguous merged schedule cells', 'MERGED_CELLS'],
  ['Expected one complete dated schedule', 'INCOMPLETE_DAY'],
  ['Expected a complete schedule for the requested date', 'INCOMPLETE_DAY'],
  ['Missing schedule notice', 'MISSING_NOTICE'],
  ['Missing or duplicate current schedule', 'INVALID_CURRENT_DAY'],
  ['Missing or unknown queue status', 'INVALID_QUEUE_STATUS'],
  ['Unconfirmed full-day supply', 'UNCONFIRMED_SUPPLY'],
  ['Unexpected day or queue count', 'INVALID_DAY_TABLE'],
  ['Expected twelve distinct queue columns', 'INVALID_QUEUE_COLUMNS'],
  ['Incomplete schedule row', 'INCOMPLETE_ROW'],
  ['Invalid interval', 'INVALID_INTERVAL'],
  ['Invalid outage time', 'INVALID_INTERVAL'],
  ['Invalid outage range', 'INVALID_INTERVAL'],
  ['Invalid outage interval', 'INVALID_INTERVAL'],
  ['Invalid bulletin interval', 'INVALID_INTERVAL'],
  ['Unexpected bulletin line', 'INVALID_BULLETIN_ROW'],
  ['Incomplete bulletin', 'INCOMPLETE_BULLETIN'],
  ['Conflicting bulletin editions', 'CONFLICTING_EDITIONS'],
  ['Schedule date mismatch', 'IMAGE_DATE_MISMATCH'],
  ['Invalid schedule digit size', 'INVALID_DIGIT_SIZE'],
  ['Ambiguous schedule digit', 'AMBIGUOUS_DIGIT'],
  ['Ambiguous lower loop', 'AMBIGUOUS_DIGIT'],
  ['Incomplete schedule line', 'INCOMPLETE_IMAGE_LINE'],
  ['Missing queue intervals', 'MISSING_INTERVALS'],
  ['Misaligned queue interval', 'MISALIGNED_INTERVAL'],
]);
const lookupCodes = new Set(['LOOKUP_EMPTY', 'LOOKUP_GROUP_MISMATCH', 'TIMEOUT']);

export function scheduleCode(message, fallback) {
  if (typeof message === 'string' && /^Missing schedule for \d{4}-\d{2}-\d{2}$/.test(message)) {
    return 'MISSING_CURRENT_DAY';
  }
  return scheduleCodes.get(message) ?? fallback;
}

export function failureCode(error, fallback) {
  if (error instanceof PngError && pngCodes.has(error.code)) {
    if (error.code === 'INVALID_PNG_FORMAT') {
      if (error.message === 'Invalid schedule image chunks') return 'INVALID_PNG_CHUNKS';
      if (error.message === 'Unsupported schedule image') return 'INVALID_PNG_HEADER';
    }
    return error.code;
  }
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'TIMEOUT';
  const network = networkCodes.get(error?.cause?.code ?? error?.code);
  if (network) return network;
  if (fallback === 'REQUEST_FAILED') return fallback;
  if (error?.message === 'Public schedule unavailable') {
    return lookupCodes.has(error.code) ? error.code : 'LOOKUP_FAILED';
  }
  return scheduleCode(error?.message, fallback);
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
