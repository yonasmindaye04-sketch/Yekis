import { InlineKeyboard } from "grammy";

/**
 * The language names carry no flag glyphs. A flag names a country, not a
 * language: Amharic, Afaan Oromoo and Tigrinya are all spoken in Ethiopia,
 * and the platform's zero-emoji rule covers bot keyboards like any other
 * user-facing surface.
 */
export function languageKeyboard(prefix = "lang"): InlineKeyboard {
  return new InlineKeyboard()
    .text("English", `${prefix}:en`)
    .text("አማርኛ", `${prefix}:am`)
    .row()
    .text("Afaan Oromoo", `${prefix}:om`)
    .text("ትግርኛ", `${prefix}:ti`);
}
