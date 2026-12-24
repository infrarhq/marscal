import { ApiError } from "../api";

/** True when the person closed or ignored the browser's passkey prompt. */
export function passkeyCancelled(err: unknown): boolean {
  return err instanceof Error && (err.name === "NotAllowedError" || err.name === "AbortError");
}

/**
 * i18n key for a passkey failure, or null when the generic error message
 * should be shown. Cancelling the browser prompt maps to its own key.
 */
export function passkeyErrorKey(err: unknown): string | null {
  if (passkeyCancelled(err)) return "passkey.error.cancelled";
  if (err instanceof ApiError && err.code === "passkey_failed") return "passkey.error.failed";
  if (err instanceof Error && "code" in err) {
    if (err.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED")
      return "passkey.error.alreadyRegistered";
    if (err.code === "ERROR_INVALID_DOMAIN" || err.code === "ERROR_INVALID_RP_ID")
      return "passkey.error.domain";
  }
  if (err instanceof Error && err.name === "InvalidStateError")
    return "passkey.error.alreadyRegistered";
  return null;
}

/** A default passkey name from the device, so most people never need to type one. */
export function defaultPasskeyName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/CrOS/.test(ua)) return "Chromebook";
  if (/Linux/.test(ua)) return "Linux";
  return "Passkey";
}
