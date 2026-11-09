/**
 * Google Meet Utilities
 *
 * Dedicated to Google Meet as the primary and default consultation video conferencing bridge.
 * Formats, sanitizes, and ensures reliable Google Meet URLs across emails, calendar exports,
 * the consultation portal, and the admin dashboard.
 */

export const DEFAULT_PERMANENT_GOOGLE_MEET_URL = "https://meet.google.com/oef-wqnp-gva";

/**
 * Strips surrounding quotes (standard and unicode curly/smart quotes), whitespace,
 * and non-ASCII characters from strings (such as environment variables or user inputs).
 */
export function cleanUrlString(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^[\s"'“”‘’`]+|[\s"'“”‘’`]+$/g, "")
    .replace(/[^\x20-\x7E]/g, "");
}

/**
 * Checks for invalid, placeholder, or synthetic meeting codes that fail in Google Meet.
 */
export function isInvalidOrFakeMeetUrl(url?: string | null): boolean {
  if (!url) return true;
  const cleaned = cleanUrlString(url).toLowerCase();
  return (
    cleaned.includes("meet.google.com/meet/") ||
    cleaned.endsWith("meet.google.com/new") ||
    cleaned.endsWith("meet.google.com/new/") ||
    cleaned === "https://meet.google.com/new" ||
    cleaned.includes("lookup/") ||
    cleaned.includes("ecf-eeee-ehf") ||
    cleaned.includes("tigconsult") ||
    cleaned.includes("tig-")
  );
}

/**
 * Validates whether a given URL is a properly formatted Google Meet URL.
 */
export function isValidGoogleMeetUrl(url?: string | null): boolean {
  if (!url) return false;
  if (isInvalidOrFakeMeetUrl(url)) return false;

  const cleaned = cleanUrlString(url).toLowerCase();
  return (
    cleaned.startsWith("https://meet.google.com/") ||
    cleaned.startsWith("http://meet.google.com/") ||
    cleaned.startsWith("meet.google.com/") ||
    /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(cleaned)
  );
}

/**
 * Normalizes any valid Google Meet input into an absolute https://meet.google.com/... URL.
 */
export function normalizeGoogleMeetUrl(raw?: string | null): string | null {
  const cleaned = cleanUrlString(raw);
  if (!cleaned || isInvalidOrFakeMeetUrl(cleaned)) return null;

  if (cleaned.startsWith("https://meet.google.com/")) {
    return cleaned;
  }
  if (cleaned.startsWith("http://meet.google.com/")) {
    return cleaned.replace(/^http:\/\//, "https://");
  }
  if (cleaned.startsWith("meet.google.com/")) {
    return `https://${cleaned}`;
  }
  if (/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(cleaned)) {
    return `https://meet.google.com/${cleaned.toLowerCase()}`;
  }
  return null;
}

/**
 * Returns the default permanent Google Meet room URL for consultations.
 * Prioritizes:
 * 1. NEXT_PUBLIC_DEFAULT_GOOGLE_MEET_URL env variable
 * 2. DEFAULT_PERMANENT_GOOGLE_MEET_URL constant
 */
export function getDefaultGoogleMeetUrl(): string {
  const envUrl = cleanUrlString(process.env.NEXT_PUBLIC_DEFAULT_GOOGLE_MEET_URL);
  const normalizedEnv = normalizeGoogleMeetUrl(envUrl);
  if (normalizedEnv) {
    return normalizedEnv;
  }
  return DEFAULT_PERMANENT_GOOGLE_MEET_URL;
}

/**
 * Returns the base URL for the application, sanitized of any quotes or trailing slashes.
 */
export function getBaseSiteUrl(): string {
  const envUrl = cleanUrlString(process.env.NEXT_PUBLIC_SITE_URL);
  if (envUrl) {
    const formatted = envUrl.replace(/\/$/, "");
    return formatted.startsWith("http") ? formatted : `https://${formatted}`;
  }
  if (typeof window !== "undefined" && window.location.origin) {
    return window.location.origin;
  }
  if (process.env.VERCEL_URL) {
    const vercel = cleanUrlString(process.env.VERCEL_URL).replace(/\/$/, "");
    return `https://${vercel}`;
  }
  return "https://www.theinfernogroup.com";
}

/**
 * Returns the direct consultation bridge URL on the website (/meet?booking=...).
 */
export function getConsultationBridgeUrl(bookingId?: string): string {
  const baseUrl = getBaseSiteUrl();
  if (bookingId) {
    return `${baseUrl}/meet?booking=${encodeURIComponent(cleanUrlString(bookingId))}`;
  }
  return `${baseUrl}/meet`;
}

/**
 * Legacy alias for formatGoogleMeetUrl.
 */
export function generateGoogleMeetCode(seed?: string, fallbackDefault?: string): string {
  return formatGoogleMeetUrl(undefined, seed, fallbackDefault);
}

/**
 * Formats and sanitizes the Google Meet URL for consultations.
 * Always resolves to a clean, valid Google Meet URL:
 * 1. Valid input Google Meet URL (if provided)
 * 2. Fallback Google Meet default (from site settings)
 * 3. Environment default Google Meet URL (NEXT_PUBLIC_DEFAULT_GOOGLE_MEET_URL)
 * 4. Permanent default Google Meet URL (DEFAULT_PERMANENT_GOOGLE_MEET_URL)
 */
export function formatGoogleMeetUrl(
  inputUrl?: string | null,
  fallbackId?: string,
  fallbackDefault?: string
): string {
  // 1. Check if direct inputUrl is a valid Google Meet link
  const normalizedInput = normalizeGoogleMeetUrl(inputUrl);
  if (normalizedInput) {
    return normalizedInput;
  }

  // 2. Check if fallbackDefault (e.g. from siteSettings) is a valid Google Meet link
  const normalizedDefault = normalizeGoogleMeetUrl(fallbackDefault);
  if (normalizedDefault) {
    return normalizedDefault;
  }

  // 3. Fallback to configured permanent Google Meet room
  const defaultMeet = getDefaultGoogleMeetUrl();
  if (defaultMeet && isValidGoogleMeetUrl(defaultMeet)) {
    return defaultMeet;
  }

  // 4. Fallback to website bridge only if no Google Meet room is found
  return getConsultationBridgeUrl(fallbackId);
}
