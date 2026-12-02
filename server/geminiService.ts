import {
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type LiveConnectParameters,
} from '@google/genai';
import type { Response } from 'express';

export const GEMINI_MODELS = {
  textPrimary: 'gemini-4-hydrogen',
  textFallback: 'gemini-3.1-flash-lite',
  transcribePrimary: 'gemini-3.5-transcribe',
  transcribeFallbacks: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const,
  ttsPrimary: 'gemini-3.8-flash-lite-tts',
  livePrimary: 'gemini-3.8-live',
} as const;

export type AiErrorCode =
  | 'AI_NOT_CONFIGURED'
  | 'AI_AUTH_ERROR'
  | 'AI_OVERLOADED'
  | 'AI_RATE_LIMITED'
  | 'AI_QUOTA_EXCEEDED'
  | 'AI_BAD_GATEWAY'
  | 'AI_TIMEOUT'
  | 'AI_MODEL_UNAVAILABLE'
  | 'AI_INVALID_REQUEST'
  | 'AI_ERROR';

export interface ClassifiedAiError {
  httpStatus: number;
  code: AiErrorCode;
  retryable: boolean;
  isHardQuota: boolean;
  isModelUnsupported: boolean;
  userMessage: string;
  upstreamDetail: string;
  retryAfterMs?: number;
}

export class GeminiConfigError extends Error {
  readonly code: AiErrorCode = 'AI_NOT_CONFIGURED';
  readonly status = 503;

  constructor(message: string) {
    super(message);
    this.name = 'GeminiConfigError';
  }
}

let cachedClient: GoogleGenAI | null = null;
let cachedKeyFingerprint = '';

function getConfiguredApiKey(): string {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiConfigError(
      'AI service is not configured on the server. Please verify GEMINI_API_KEY in Settings > Secrets.',
    );
  }
  return apiKey;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getConfiguredApiKey();
  // Fingerprint by length + last 4 chars only in memory so key rotation refreshes the client without storing/logging raw keys
  const fingerprint = `${apiKey.length}:${apiKey.slice(-4)}`;
  if (!cachedClient || cachedKeyFingerprint !== fingerprint) {
    cachedClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKeyFingerprint = fingerprint;
  }
  return cachedClient;
}

export function isGeminiConfigured(): boolean {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

interface ParsedUpstreamPayload {
  status?: number;
  grpcStatus?: string;
  message?: string;
  retryAfterMs?: number;
}

function parseUpstreamErrorPayload(error: unknown): ParsedUpstreamPayload {
  const result: ParsedUpstreamPayload = {};
  if (!error || typeof error !== 'object') {
    if (typeof error === 'string') result.message = error;
    return result;
  }

  const errObj = error as Record<string, unknown>;
  if (typeof errObj.status === 'number') {
    result.status = errObj.status;
  } else if (typeof errObj.statusCode === 'number') {
    result.status = errObj.statusCode;
  } else if (typeof errObj.code === 'number') {
    result.status = errObj.code;
  }

  if (typeof errObj.message === 'string') {
    result.message = errObj.message;
  }

  // Extract Retry-After from headers or Google RPC RetryInfo if present
  const headers = errObj.headers as Record<string, unknown> | undefined;
  const retryAfterHeader = headers?.['retry-after'] ?? headers?.['Retry-After'];
  if (typeof retryAfterHeader === 'string' || typeof retryAfterHeader === 'number') {
    const secs = Number(retryAfterHeader);
    if (Number.isFinite(secs) && secs > 0 && secs <= 30) {
      result.retryAfterMs = Math.round(secs * 1000);
    }
  }

  // @google/genai ApiError frequently embeds a JSON payload in error.message:
  // '{"error":{"code":503,"message":"...","status":"UNAVAILABLE"}}'
  if (result.message) {
    const trimmed = result.message.trim();
    const jsonStart = trimmed.indexOf('{');
    if (jsonStart >= 0) {
      try {
        const parsed = JSON.parse(trimmed.slice(jsonStart)) as {
          error?: {
            code?: number;
            message?: string;
            status?: string;
            details?: Array<{ retryDelay?: string }>;
          };
        };
        if (parsed.error) {
          if (typeof parsed.error.code === 'number') {
            result.status = parsed.error.code;
          }
          if (typeof parsed.error.status === 'string') {
            result.grpcStatus = parsed.error.status.toUpperCase();
          }
          if (typeof parsed.error.message === 'string') {
            result.message = parsed.error.message;
          }
          const retryDelayStr = parsed.error.details?.find(
            (d) => typeof d.retryDelay === 'string',
          )?.retryDelay;
          if (retryDelayStr) {
            const match = retryDelayStr.match(/(\d+(?:\.\d+)?)s/);
            if (match) {
              const ms = Math.round(Number(match[1]) * 1000);
              if (Number.isFinite(ms) && ms > 0 && ms <= 15000) {
                result.retryAfterMs = ms;
              }
            }
          }
        }
      } catch {
        // Message is not JSON; keep raw text for classification
      }
    }
  }

  return result;
}

export function classifyGeminiError(error: unknown): ClassifiedAiError {
  if (error instanceof GeminiConfigError) {
    return {
      httpStatus: 503,
      code: 'AI_NOT_CONFIGURED',
      retryable: false,
      isHardQuota: false,
      isModelUnsupported: false,
      userMessage:
        'Sainik Canteen AI is temporarily unavailable because the server AI service is not configured.',
      upstreamDetail: error.message,
    };
  }

  const parsed = parseUpstreamErrorPayload(error);
  const rawMessage = parsed.message || (error instanceof Error ? error.message : String(error));
  const lower = rawMessage.toLowerCase();
  const status = parsed.status;
  const grpcStatus = parsed.grpcStatus || '';

  // 1. Missing / invalid API key or auth scope failure
  if (
    status === 401 ||
    status === 403 ||
    grpcStatus === 'PERMISSION_DENIED' ||
    grpcStatus === 'UNAUTHENTICATED' ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('insufficient authentication scopes')
  ) {
    return {
      httpStatus: 503,
      code: 'AI_AUTH_ERROR',
      retryable: false,
      isHardQuota: false,
      isModelUnsupported: false,
      userMessage:
        'AI service authorization failed. Please verify the Gemini API key in Settings > Secrets.',
      upstreamDetail: rawMessage.slice(0, 260),
    };
  }

  // 2. HTTP 503 / UNAVAILABLE / overloaded
  if (
    status === 503 ||
    grpcStatus === 'UNAVAILABLE' ||
    lower.includes('503') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('service unavailable')
  ) {
    return {
      httpStatus: 503,
      code: 'AI_OVERLOADED',
      retryable: true,
      isHardQuota: false,
      isModelUnsupported: false,
      userMessage:
        'Sainik Canteen AI is currently experiencing high demand. Please wait a few seconds and try again.',
      upstreamDetail: rawMessage.slice(0, 260),
      retryAfterMs: parsed.retryAfterMs,
    };
  }

  // 3. HTTP 429 / RESOURCE_EXHAUSTED (distinguish hard plan quota vs transient rate limit)
  if (
    status === 429 ||
    grpcStatus === 'RESOURCE_EXHAUSTED' ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    const isHardQuota =
      lower.includes('exceeded your current quota') ||
      lower.includes('plan and billing') ||
      lower.includes('limit: 0');
    return {
      httpStatus: 429,
      code: isHardQuota ? 'AI_QUOTA_EXCEEDED' : 'AI_RATE_LIMITED',
      retryable: true,
      isHardQuota,
      isModelUnsupported: false,
      userMessage: isHardQuota
        ? 'This AI feature has reached its current API plan quota limit. Standard Store Chat remains available, or you can upgrade the API key in Settings > Secrets.'
        : 'Too many AI requests at the moment. Please wait a few seconds and try again.',
      upstreamDetail: rawMessage.slice(0, 260),
      retryAfterMs: parsed.retryAfterMs,
    };
  }

  // 4. HTTP 504 / DEADLINE_EXCEEDED / Timeout
  if (
    status === 504 ||
    grpcStatus === 'DEADLINE_EXCEEDED' ||
    lower.includes('504') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('aborted')
  ) {
    return {
      httpStatus: 504,
      code: 'AI_TIMEOUT',
      retryable: true,
      isHardQuota: false,
      isModelUnsupported: false,
      userMessage:
        'The AI service took too long to respond. Please try your request again.',
      upstreamDetail: rawMessage.slice(0, 260),
      retryAfterMs: parsed.retryAfterMs,
    };
  }

  // 5. HTTP 502 / Bad Gateway / transient network failure / 500 internal upstream
  if (
    status === 502 ||
    status === 500 ||
    grpcStatus === 'INTERNAL' ||
    lower.includes('502') ||
    lower.includes('bad gateway') ||
    lower.includes('econnreset') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed') ||
    lower.includes('network error')
  ) {
    return {
      httpStatus: 502,
      code: 'AI_BAD_GATEWAY',
      retryable: true,
      isHardQuota: false,
      isModelUnsupported: false,
      userMessage:
        'The AI service encountered a temporary connection issue. Please try again shortly.',
      upstreamDetail: rawMessage.slice(0, 260),
      retryAfterMs: parsed.retryAfterMs,
    };
  }

  // 6. HTTP 404 / Model not found or unsupported for endpoint
  if (
    status === 404 ||
    grpcStatus === 'NOT_FOUND' ||
    lower.includes('is not found for api version') ||
    lower.includes('unexpected server response: 404') ||
    lower.includes('not supported for generatecontent')
  ) {
    return {
      httpStatus: 503,
      code: 'AI_MODEL_UNAVAILABLE',
      retryable: false,
      isHardQuota: false,
      isModelUnsupported: true,
      userMessage:
        'This AI capability is temporarily unavailable on the current AI model configuration. Please try again later.',
      upstreamDetail: rawMessage.slice(0, 260),
    };
  }

  // 7. HTTP 400 / INVALID_ARGUMENT
  if (
    status === 400 ||
    grpcStatus === 'INVALID_ARGUMENT' ||
    lower.includes('invalid json payload') ||
    lower.includes('invalid_argument')
  ) {
    return {
      httpStatus: 400,
      code: 'AI_INVALID_REQUEST',
      retryable: false,
      isHardQuota: false,
      isModelUnsupported: lower.includes('cannot find field'),
      userMessage:
        'Could not process that AI request right now. Please simplify your input and try again.',
      upstreamDetail: rawMessage.slice(0, 260),
    };
  }

  return {
    httpStatus: 500,
    code: 'AI_ERROR',
    retryable: false,
    isHardQuota: false,
    isModelUnsupported: false,
    userMessage: 'Unable to complete the AI request right now. Please try again shortly.',
    upstreamDetail: rawMessage.slice(0, 260),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  /** Human-readable label for server logs, e.g. 'chat' or 'scan-list' */
  operationName: string;
  /** Maximum retries per model for transient 503/429/502/504 errors (default 3 => 4 attempts) */
  maxRetries?: number;
  /** Initial backoff delay in ms (default 700ms) */
  baseDelayMs?: number;
  /** Maximum backoff delay in ms (default 6000ms) */
  maxDelayMs?: number;
  /** Custom sleep injector (used for unit testing backoff without real wall-clock wait) */
  sleepFn?: (ms: number) => Promise<void>;
}

export interface RetryResult<T> {
  value: T;
  modelUsed: string;
  attempts: number;
  usedFallback: boolean;
}

/**
 * Executes a Gemini SDK call across an ordered list of models with automatic
 * exponential backoff + jitter for transient 503, 429, 502, and 504 errors,
 * and automatic model fallback when the primary model remains unavailable.
 */
export async function executeGeminiWithFallback<T>(
  models: readonly string[],
  runner: (model: string, attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<RetryResult<T>> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 700;
  const maxDelayMs = options.maxDelayMs ?? 6000;
  const wait = options.sleepFn ?? sleep;

  let lastError: unknown;
  let totalAttempts = 0;

  for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
    const model = models[modelIndex];
    const isFallback = modelIndex > 0;
    const retriesForThisModel = isFallback ? Math.min(2, maxRetries) : maxRetries;

    for (let attempt = 0; attempt <= retriesForThisModel; attempt++) {
      totalAttempts += 1;
      try {
        const value = await runner(model, attempt);
        if (attempt > 0 || isFallback) {
          console.info(
            `[Gemini:${options.operationName}] Succeeded with model=${model} on attempt=${attempt + 1} (totalAttempts=${totalAttempts}, fallback=${isFallback})`,
          );
        }
        return {
          value,
          modelUsed: model,
          attempts: totalAttempts,
          usedFallback: isFallback,
        };
      } catch (error) {
        lastError = error;
        const classified = classifyGeminiError(error);

        console.warn(
          `[Gemini:${options.operationName}] model=${model} attempt=${attempt + 1}/${retriesForThisModel + 1} failed (${classified.code}, HTTP ${classified.httpStatus}): ${classified.upstreamDetail}`,
        );

        // If this model is not found/unsupported on the endpoint, immediately try next fallback model if available
        if (classified.isModelUnsupported && modelIndex < models.length - 1) {
          break;
        }

        // If non-retryable (e.g. bad request, auth error, missing key), fail immediately
        if (!classified.retryable) {
          throw error;
        }

        // For hard billing/plan quota exhaustion, perform at most 1 short retry on primary then fall back / fail fast
        const allowedRetries = classified.isHardQuota
          ? Math.min(1, retriesForThisModel)
          : retriesForThisModel;

        if (attempt < allowedRetries) {
          const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
          const jitter = Math.round(Math.random() * Math.min(450, expDelay * 0.35));
          const delayMs = classified.retryAfterMs
            ? Math.min(maxDelayMs, classified.retryAfterMs)
            : expDelay + jitter;
          await wait(delayMs);
          continue;
        }

        // Exhausted retries for this model; loop proceeds to fallback model if present
        break;
      }
    }
  }

  throw lastError;
}

export async function generateContentWithRetry(
  models: readonly string[],
  buildParams: (model: string) => GenerateContentParameters,
  options: RetryOptions,
): Promise<RetryResult<GenerateContentResponse>> {
  const ai = getGeminiClient();
  return executeGeminiWithFallback(
    models,
    (model) => ai.models.generateContent(buildParams(model)),
    options,
  );
}

export async function connectGeminiLiveWithRetry(
  models: readonly string[],
  buildParams: (model: string) => LiveConnectParameters,
  options: RetryOptions,
): Promise<RetryResult<Awaited<ReturnType<GoogleGenAI['live']['connect']>>>> {
  const ai = getGeminiClient();
  return executeGeminiWithFallback(
    models,
    (model) => ai.live.connect(buildParams(model)),
    {
      ...options,
      maxRetries: options.maxRetries ?? 2,
      baseDelayMs: options.baseDelayMs ?? 600,
    },
  );
}

export function sendGeminiErrorResponse(
  res: Response,
  error: unknown,
  operationName: string,
): void {
  const classified = classifyGeminiError(error);
  console.error(
    `[Gemini:${operationName}] Returning HTTP ${classified.httpStatus} (${classified.code}): ${classified.upstreamDetail}`,
  );
  res.status(classified.httpStatus).json({
    error: classified.userMessage,
    code: classified.code,
    retryable: classified.retryable,
  });
}
