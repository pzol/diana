export const DIANA_MIN_API_VERSION = 1;
export const DIANA_API_VERSION = 4;
export const PUSH_TOKENS_REQUIRED_API_VERSION = 2;
export const PLACES_REQUIRED_API_VERSION = 3;
export const MEAL_MEDALS_REQUIRED_API_VERSION = 4;

export const DIANA_API_VERSION_HEADER = "X-Diana-Api-Version";
export const DIANA_REQUIRED_API_VERSION_HEADER = "X-Diana-Required-Api-Version";

export const API_VERSION_UNSUPPORTED_CODE = "api_version_unsupported";
export const API_VERSION_UNSUPPORTED_MESSAGE =
  "This feature requires a newer server version. Please try again after the server is updated.";

const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

export function parseApiVersionHeader(value: string | null | undefined): number | null {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  if (!POSITIVE_INT_PATTERN.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function isApiVersionUnsupported(requiredVersion: number, serverVersion: number | null): boolean {
  if (requiredVersion <= DIANA_MIN_API_VERSION && serverVersion === null) {
    return false;
  }
  return serverVersion === null || serverVersion < requiredVersion;
}
