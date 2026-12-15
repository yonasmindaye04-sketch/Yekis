// === PROOF STATISTICS COPY ===============================================
//
// The words around the platform's own figures.
//
// WHY A SEPARATE COPY MODULE
// The proof statistics are a small, self-contained surface with four
// languages, and the labels have to agree with the backend's catalogue. A
// dedicated module keeps the four dictionaries side by side, exactly like
// the dashboard and settings copy modules, so a missing translation is
// visible in one place.
//
// WHAT THE COPY MAY NOT DO
// It may not imply a rate, a success, a saving or a member count. The labels
// say what was counted — money held in escrow, money refunded, milestones
// completed — and the note says where the figures come from and that they
// are rounded down.
// ==========================================================================

import type { Language } from "../../i18n";

export type ProofStatKey =
  | "escrow_held"
  | "refunds_processed"
  | "milestones_completed";

export interface ProofStatsCopy {
  title: string;
  desc: string;
  /** The "as of" line under the figures. */
  asOf: (date: string) => string;
  labels: Record<ProofStatKey, string>;
  /** Exactly what each figure counts, shown under the label. */
  definitions: Record<ProofStatKey, string>;
}

export const PROOF_STATS_COPY: Record<Language, ProofStatsCopy> = {
  en: {
    title: "How Yekis is running",
    desc: "Figures from the platform's own ledger. They cover real accounts only, and amounts are rounded down so no single payment can be reconstructed from them.",
    asOf: (date) => `As of ${date}`,
    labels: {
      escrow_held: "Currently held in escrow",
      refunds_processed: "Refunded to clients after disputes",
      milestones_completed: "Milestones completed and paid out",
    },
    definitions: {
      escrow_held:
        "Milestones whose client and freelancer are both members in good standing. Staff, demo, test, guest and suspended accounts are excluded.",
      refunds_processed:
        "Disputes resolved in the client's favour, for milestones between members in good standing.",
      milestones_completed:
        "Released in full to the freelancer: the released amount equals the funded amount and nothing was refunded.",
    },
  },
  am: {
    title: "የየክስ አስካይን ሁኔታ",
    desc: "ከየክስ ዕቃት መዝገብ የተወጡ አሃዞች። ብቻ እውነተኛ መለያዎችን ያካትታሉ፤ የክፍያ መጠን ወደ ታች ስለሚቀናሰል አንድ ክፍያ ከሁሉም መለየት አይቻልም።",
    asOf: (date) => `እስከ ${date}`,
    labels: {
      escrow_held: "በአስተዓማኒ ውስጥ እየተጠበቀ",
      refunds_processed: "የግርክት ጉዳው በደረሰኝ ሲፈታተል ወደ ደረጃው የተመለሰ",
      milestones_completed: "የተጠናቀቁ እና የተከፍሉ ምዕራፎች",
    },
    definitions: {
      escrow_held:
        "ደንበኛውና ሰራተኛው ትክክለኛ አባላት ለሆኑ ምዕራፎች ብቻ፤ የሰራተኛ ሰራተኞች፣ ማሳያ፣ የሙከራ፣ የእንግዳና የተጠለፉ መለያዎች አይካተቱም።",
      refunds_processed:
        "በደንበኛው ጥቅም ላይ የተፈቱ ግርክቶች፣ በትክክለኛ አባላት መካከል ላሉ ምዕራፎች።",
      milestones_completed:
        "ሙሉ በሙሉ ለሰራተኛው የተለቀቀ፡ የተለቀቀው ከተጠራቀመው ጋር እኩል እና ምንም ያልተመለሰ።",
    },
  },
  om: {
    title: "Yoo Yekis hojjetu",
    desc: "Numeroo daanii Yekis irratti galmaa'an qabiyyee daldalaa irratti qofa dhaabbata. Ragaa dhugaa qofaaf qopheeffamaa irratti dhaabbata, qabiyyee tokkoon osoo hinargi.",
    asOf: (date) => `Hanga ${date}`,
    labels: {
      escrow_held: "Qabiyyee ta'aa ee escrow keessa jira",
      refunds_processed: "Maallaqni maqaa waajjiraa geree booda deeyyame",
      milestones_completed: "Milaattoota xumuramee qaqqabe",
    },
    definitions: {
      escrow_held:
        "Milestones whose client and freelancer are both members in good standing. Staff, demo, test, guest and suspended accounts are excluded.",
      refunds_processed:
        "Disputes resolved in the client's favour, for milestones between members in good standing.",
      milestones_completed:
        "Released in full to the freelancer: the released amount equals the funded amount and nothing was refunded.",
    },
  },
  ti: {
    title: "ናይት የየክስ አስካይን ነው",
    desc: "ከየክስ የሂሳብ መዝገብ የተወጡ ቁጥሮች። እውነተኛ መለያዎችን ብቻ ያካትታሉ፤ የክፍያ መጠን ወደ ታች ስለሚቀናሰል ከአንድ ክፍያ ለመለየት አይቻልም።",
    asOf: (date) => `እስከ ${date}`,
    labels: {
      escrow_held: "በአስተዓማኒ ውስጥ የተጠበቀ",
      refunds_processed: "የግርክት ጉዳው በደረሰኝ ሲፈታተል የተመለሰ",
      milestones_completed: "የተጠናቀቁ እና የተከፍሉ ምዕራፎች",
    },
    definitions: {
      escrow_held:
        "Milestones whose client and freelancer are both members in good standing. Staff, demo, test, guest and suspended accounts are excluded.",
      refunds_processed:
        "Disputes resolved in the client's favour, for milestones between members in good standing.",
      milestones_completed:
        "Released in full to the freelancer: the released amount equals the funded amount and nothing was refunded.",
    },
  },
};
