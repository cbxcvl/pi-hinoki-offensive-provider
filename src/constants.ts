/** Provider identity and endpoint defaults for Hinoki Security inference. */

export const PROVIDER_ID = "hinoki";
export const PROVIDER_NAME = "Hinoki Security";

/** Hinoki's OpenAI-compatible inference API. */
export const DEFAULT_BASE_URL = "https://inference.hinoki.security/v1";

export const API_KEY_ENV = "HINOKI_API_KEY";
export const BASE_URL_ENV = "HINOKI_BASE_URL";
export const MAX_OUTPUT_TOKENS_ENV = "HINOKI_MAX_OUTPUT_TOKENS";
export const REASONING_ENV = "HINOKI_REASONING";

/** Chat wire used by every Hinoki model. */
export const CHAT_API = "openai-completions";

/** Conservative network timeout for catalog and usage reads. */
export const REQUEST_TIMEOUT_MS = 10_000;

/** Used when the catalog omits `context_window`. */
export const DEFAULT_CONTEXT_WINDOW = 1_048_576;

/** Used when neither the catalog nor the environment declares an output limit. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 32_768;

/** Hinoki API keys are prefixed; only used for validation messages. */
export const API_KEY_PREFIX = "hnk_";
