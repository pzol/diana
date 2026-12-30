import { DeleteAccountResponseSchema, type DeleteAccountResponse } from "@diana/contracts";
import { dianaApiFetch, isApiVersionUnsupportedError } from "../dianaApiFetch";
import { parseAuthErrorDetail } from "./authHelpers";

const DELETE_ACCOUNT_TIMEOUT_MS = 15_000;

export class DeleteAccountAmbiguousError extends Error {
  constructor(
    message = "Your session expired or your account was already deleted on the server. You can erase all local data on this device now, or sign in again to retry.",
  ) {
    super(message);
    this.name = "DeleteAccountAmbiguousError";
  }
}

export class AccountLocalWipeError extends Error {
  constructor(
    message = "Your account was deleted on the server, but erasing local data on this device failed. Tap Erase This Device to finish cleaning up.",
  ) {
    super(message);
    this.name = "AccountLocalWipeError";
  }
}

export type AccountDeletionWipeDeps = {
  markPendingWipe: () => Promise<void>;
  clearAuthSession: () => Promise<void>;
  resetSync: () => Promise<void>;
  resetFoodLog: () => Promise<void>;
  resetLegacyWeekPlans: () => Promise<void>;
  resetShoppingLists: () => Promise<void>;
  resetSharedShopping: () => Promise<void>;
  resetFriends: () => Promise<void>;
  resetActivity: () => Promise<void>;
  resetWeeklyCheckIn: () => Promise<void>;
  resetReminders: () => Promise<void>;
  resetAiCredits: () => Promise<void>;
  clearDeleteAttempted: () => Promise<void>;
  clearPendingWipe: () => Promise<void>;
};

export type DeleteAccountDeps = AccountDeletionWipeDeps & {
  sessionToken: string | null;
  apiUrl: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  wasDeleteAttempted: () => Promise<boolean>;
  markDeleteAttempted: () => Promise<void>;
};

async function readTextWithSignal(res: Response, signal: AbortSignal): Promise<string> {
  if (signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  return await new Promise<string>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    res.text().then(
      (text) => {
        signal.removeEventListener("abort", onAbort);
        resolve(text);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export async function runAccountDeletionWipe(deps: AccountDeletionWipeDeps): Promise<void> {
  await deps.markPendingWipe();
  await deps.clearAuthSession();
  await deps.resetSync();
  await deps.resetFoodLog();
  await deps.resetLegacyWeekPlans();
  await deps.resetShoppingLists();
  await deps.resetSharedShopping();
  await deps.resetFriends();
  await deps.resetActivity();
  await deps.resetWeeklyCheckIn();
  await deps.resetReminders();
  await deps.resetAiCredits();
  await deps.clearDeleteAttempted();
  await deps.clearPendingWipe();
}

export async function executeDeleteAccount(deps: DeleteAccountDeps): Promise<DeleteAccountResponse> {
  const token = deps.sessionToken?.trim() ?? "";
  if (!token) {
    throw new Error("No signed-in account to delete.");
  }

  const hadPriorDeleteAttempt = await deps.wasDeleteAttempted();
  await deps.markDeleteAttempted();

  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DELETE_ACCOUNT_TIMEOUT_MS;
  const baseUrl = deps.apiUrl.replace(/\/+$/, "");

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let res: Response;
  let bodyText = "";
  try {
    res = await dianaApiFetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
      fetchImpl: fetchFn,
    });
    if (res.status !== 401) {
      bodyText = await readTextWithSignal(res, controller.signal);
    }
  } catch (err) {
    if (isApiVersionUnsupportedError(err)) {
      if (!hadPriorDeleteAttempt) {
        await deps.clearDeleteAttempted().catch(() => {});
      }
      throw err;
    }
    if (timedOut) {
      throw new Error("Unable to reach server: account deletion request timed out. Please try again.");
    }
    const detail = err instanceof Error && err.message.trim() ? ` (${err.message.trim()})` : "";
    throw new Error(
      `Unable to reach server to delete your account${detail}. Please check your connection and try again.`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) {
    if (hadPriorDeleteAttempt) {
      throw new DeleteAccountAmbiguousError();
    }
    await deps.clearDeleteAttempted().catch(() => {});
    throw new Error("Your session has expired. Please sign in again and retry deleting your account.");
  }

  if (!res.ok) {
    const detail = parseAuthErrorDetail(bodyText);
    throw new Error(
      detail
        ? `Account deletion failed (${res.status}): ${detail}`
        : `Account deletion failed (HTTP ${res.status}). Please try again.`,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(bodyText);
  } catch {
    throw new Error("Invalid account deletion response from server.");
  }

  const parsed = DeleteAccountResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error("Unexpected account deletion response format from server.");
  }

  try {
    await runAccountDeletionWipe(deps);
  } catch {
    throw new AccountLocalWipeError();
  }

  return parsed.data;
}
