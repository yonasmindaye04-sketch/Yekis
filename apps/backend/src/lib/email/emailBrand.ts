import { env } from "../../config/env.js";

/**
 * Absolute URL of the Yekis mark used in email headers.
 *
 * The file is a PNG, not the source SVG: Gmail, Outlook and most webmail strip
 * or refuse SVG images, and an inline data URI is blocked by the same clients.
 * A hosted raster is the one form every client can render. The PNG is built
 * from `apps/frontend/public/yj-logo.svg` and served by the SPA, so it shares
 * the origin that members already trust for the app.
 */
export function emailLogoUrl(): string {
  return `${env.FRONTEND_URL.replace(/\/+$/, "")}/yj-logo.png`;
}
