import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  API_VERSION_UNSUPPORTED_CODE,
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION,
  DIANA_API_VERSION_HEADER,
  DIANA_MIN_API_VERSION,
  DIANA_REQUIRED_API_VERSION_HEADER,
  MEAL_MEDALS_REQUIRED_API_VERSION,
  PLACES_REQUIRED_API_VERSION,
  PUSH_TOKENS_REQUIRED_API_VERSION,
  isApiVersionUnsupported,
  parseApiVersionHeader,
} from "./apiVersion";

describe("apiVersion contracts", () => {
  test("exports expected constants", () => {
    assert.equal(DIANA_MIN_API_VERSION, 1);
    assert.equal(DIANA_API_VERSION, 4);
    assert.equal(PUSH_TOKENS_REQUIRED_API_VERSION, 2);
    assert.equal(PLACES_REQUIRED_API_VERSION, 3);
    assert.equal(MEAL_MEDALS_REQUIRED_API_VERSION, 4);
    assert.equal(DIANA_API_VERSION_HEADER, "X-Diana-Api-Version");
    assert.equal(DIANA_REQUIRED_API_VERSION_HEADER, "X-Diana-Required-Api-Version");
    assert.equal(API_VERSION_UNSUPPORTED_CODE, "api_version_unsupported");
    assert.equal(
      API_VERSION_UNSUPPORTED_MESSAGE,
      "This feature requires a newer server version. Please try again after the server is updated.",
    );
  });

  test("parseApiVersionHeader accepts valid strictly positive safe integers", () => {
    assert.equal(parseApiVersionHeader("1"), 1);
    assert.equal(parseApiVersionHeader("2"), 2);
    assert.equal(parseApiVersionHeader("42"), 42);
    assert.equal(parseApiVersionHeader("  7 \t\n"), 7);
    assert.equal(parseApiVersionHeader(String(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER);
  });

  test("parseApiVersionHeader rejects invalid, non-positive, non-integer, empty, or unsafe values", () => {
    assert.equal(parseApiVersionHeader(null), null);
    assert.equal(parseApiVersionHeader(undefined), null);
    assert.equal(parseApiVersionHeader(""), null);
    assert.equal(parseApiVersionHeader("   "), null);
    assert.equal(parseApiVersionHeader("0"), null);
    assert.equal(parseApiVersionHeader("01"), null);
    assert.equal(parseApiVersionHeader("-1"), null);
    assert.equal(parseApiVersionHeader("+1"), null);
    assert.equal(parseApiVersionHeader("1.5"), null);
    assert.equal(parseApiVersionHeader("1.0"), null);
    assert.equal(parseApiVersionHeader("1e2"), null);
    assert.equal(parseApiVersionHeader("abc"), null);
    assert.equal(parseApiVersionHeader("1abc"), null);
    assert.equal(parseApiVersionHeader("9007199254740992"), null);
    assert.equal(parseApiVersionHeader("999999999999999999999999999999"), null);
  });

  test("isApiVersionUnsupported keeps baseline v1 compatible with servers omitting the header", () => {
    assert.equal(isApiVersionUnsupported(1, null), false);
    assert.equal(isApiVersionUnsupported(1, 1), false);
    assert.equal(isApiVersionUnsupported(1, 2), false);
  });

  test("isApiVersionUnsupported rejects missing or older server versions for v2+", () => {
    assert.equal(isApiVersionUnsupported(2, null), true);
    assert.equal(isApiVersionUnsupported(2, 1), true);
    assert.equal(isApiVersionUnsupported(2, 2), false);
    assert.equal(isApiVersionUnsupported(2, 3), false);

    assert.equal(isApiVersionUnsupported(3, null), true);
    assert.equal(isApiVersionUnsupported(3, 1), true);
    assert.equal(isApiVersionUnsupported(3, 2), true);
    assert.equal(isApiVersionUnsupported(3, 3), false);
    assert.equal(isApiVersionUnsupported(3, 4), false);

    assert.equal(isApiVersionUnsupported(4, null), true);
    assert.equal(isApiVersionUnsupported(4, 3), true);
    assert.equal(isApiVersionUnsupported(4, 4), false);
    assert.equal(isApiVersionUnsupported(4, 5), false);
  });
});
