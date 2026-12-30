import { Platform, Share } from "react-native";

export type ShareTextOutcome = "shared" | "copied" | "cancelled" | "unavailable";

/**
 * Shares plain text via the native OS share sheet, or Web Share API / clipboard fallback on web.
 */
export async function deliverShareText(text: string, title: string): Promise<ShareTextOutcome> {
  if (Platform.OS === "web") {
    const nav = globalThis.navigator as
      | {
          share?: (data: { title?: string; text?: string }) => Promise<void>;
          clipboard?: { writeText?: (value: string) => Promise<void> };
        }
      | undefined;
    if (typeof nav?.share === "function") {
      try {
        await nav.share({ title, text });
        return "shared";
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return "cancelled";
        }
      }
    }
    if (typeof nav?.clipboard?.writeText === "function") {
      await nav.clipboard.writeText(text);
      return "copied";
    }
    return "unavailable";
  }

  await Share.share({ title, message: text });
  return "shared";
}
