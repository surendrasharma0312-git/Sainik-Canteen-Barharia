/**
 * Shared client-side AI request & error-handling utility for Sainik Canteen Barharia.
 * Communicates strictly with server-side /api/gemini/* endpoints (never handles API keys in browser).
 */

export class AiServiceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(message: string, status = 500, code = 'AI_ERROR', retryable = false) {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

interface ServerAiErrorPayload {
  error?: string;
  code?: string;
  retryable?: boolean;
}

const DEFAULT_FALLBACK_MESSAGES: Record<number, string> = {
  400: 'Could not process this AI request. Please check your input and try again.',
  401: 'AI service authorization is unavailable right now. Please try again later.',
  403: 'AI service authorization is unavailable right now. Please try again later.',
  429: 'The AI service is temporarily busy or has reached its current quota limit. Please try again shortly.',
  502: 'The AI service encountered a temporary connection issue. Please try again in a moment.',
  503: 'Sainik Canteen AI is currently experiencing high demand. Please wait a moment and try again.',
  504: 'The AI service took too long to respond. Please try again.',
};

/**
 * Normalizes any raw server/network/WebSocket error string into a clean,
 * customer-friendly message (never leaking raw JSON payloads or stack traces).
 */
export function sanitizeAiErrorMessage(raw: unknown, fallback = 'AI service is temporarily unavailable. Please try again shortly.'): string {
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === 'string'
        ? raw
        : '';
  const trimmed = text.trim();
  if (!trimmed) return fallback;

  const lower = trimmed.toLowerCase();

  // Catch raw serialized Google API JSON payloads if they ever appear
  if (trimmed.startsWith('{') || lower.includes('"status":"unavailable"') || lower.includes('"code":503')) {
    if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
      return DEFAULT_FALLBACK_MESSAGES[503];
    }
    if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
      return DEFAULT_FALLBACK_MESSAGES[429];
    }
    if (lower.includes('504') || lower.includes('deadline_exceeded')) {
      return DEFAULT_FALLBACK_MESSAGES[504];
    }
    if (lower.includes('502') || lower.includes('bad gateway')) {
      return DEFAULT_FALLBACK_MESSAGES[502];
    }
    return fallback;
  }

  if (lower.includes('unexpected server response: 404') || lower.includes('not found for api version')) {
    return 'This AI voice feature is temporarily unavailable right now. Please try standard chat or voice input.';
  }

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    return 'Unable to reach Sainik Canteen server. Please check your internet connection and try again.';
  }

  if (lower.includes('aborted') || lower.includes('timeout')) {
    return DEFAULT_FALLBACK_MESSAGES[504];
  }

  return trimmed;
}

export function formatAiError(error: unknown, fallback?: string): string {
  if (error instanceof AiServiceError) {
    return sanitizeAiErrorMessage(error.message, fallback);
  }
  return sanitizeAiErrorMessage(error, fallback);
}

export interface PostAiOptions {
  timeoutMs?: number;
  /** Light transport-level retry if proxy drops connection (502/504/network); Gemini retries happen on server */
  transportRetries?: number;
  fallbackError?: string;
}

export async function postAiEndpoint<TResponse>(
  url: string,
  payload: unknown,
  options: PostAiOptions = {},
): Promise<TResponse> {
  const timeoutMs = options.timeoutMs ?? 45000;
  const maxTransportRetries = options.transportRetries ?? 1;

  for (let attempt = 0; attempt <= maxTransportRetries; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const contentType = response.headers.get('content-type') || '';
      let parsedBody: (TResponse & ServerAiErrorPayload) | null = null;

      if (contentType.includes('application/json')) {
        try {
          parsedBody = (await response.json()) as TResponse & ServerAiErrorPayload;
        } catch {
          parsedBody = null;
        }
      }

      if (response.ok) {
        if (parsedBody === null) {
          throw new AiServiceError(
            options.fallbackError || 'Received an empty response from the AI service.',
            502,
            'AI_BAD_GATEWAY',
            true,
          );
        }
        return parsedBody;
      }

      // Retry once on transient proxy/gateway drops (non-JSON 502/504 from reverse proxy)
      const isProxyGatewayDrop =
        (response.status === 502 || response.status === 504) && !parsedBody?.code;

      if (isProxyGatewayDrop && attempt < maxTransportRetries) {
        await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
        continue;
      }

      const defaultByStatus =
        DEFAULT_FALLBACK_MESSAGES[response.status] ||
        options.fallbackError ||
        'AI service is temporarily unavailable. Please try again shortly.';

      const message = sanitizeAiErrorMessage(parsedBody?.error, defaultByStatus);
      const code = parsedBody?.code || `HTTP_${response.status}`;
      const retryable =
        typeof parsedBody?.retryable === 'boolean'
          ? parsedBody.retryable
          : [429, 502, 503, 504].includes(response.status);

      throw new AiServiceError(message, response.status, code, retryable);
    } catch (error) {
      if (error instanceof AiServiceError) {
        throw error;
      }

      const isAbort = error instanceof DOMException && error.name === 'AbortError';
      if (!isAbort && attempt < maxTransportRetries) {
        await new Promise((r) => window.setTimeout(r, 800 * (attempt + 1)));
        continue;
      }

      if (isAbort) {
        throw new AiServiceError(
          DEFAULT_FALLBACK_MESSAGES[504],
          504,
          'AI_TIMEOUT',
          true,
        );
      }

      throw new AiServiceError(
        sanitizeAiErrorMessage(error, options.fallbackError),
        0,
        'NETWORK_ERROR',
        true,
      );
    } finally {
      window.clearTimeout(timer);
    }
  }

  throw new AiServiceError(
    options.fallbackError || DEFAULT_FALLBACK_MESSAGES[503],
    503,
    'AI_OVERLOADED',
    true,
  );
}
