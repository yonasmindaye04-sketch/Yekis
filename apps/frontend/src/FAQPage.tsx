import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { type Language, useI18n } from "./i18n";
import { events } from "./analytics";
import { openSupportChat } from "./components/supportChatEvents";
import { StudioBreadcrumb } from "./components/StudioScrollMotion";

interface FAQPageProps {
  onNavigate?: (view: string) => void;
  onStart?: (mode: "login" | "register") => void;
}

type FAQCategoryId =
  | "getting-started"
  | "escrow"
  | "payouts"
  | "disputes"
  | "verification";

type FAQActionTarget = {
  page: "fees" | "case-studies" | "about";
  label: Record<Language, string>;
};

interface FAQItem {
  id: string;
  num: string;
  category: FAQCategoryId;
  question: Record<Language, string>;
  answer: Record<Language, string>;
  highlight: Record<Language, string>;
  slaMetric: Record<Language, string>;
  action?: FAQActionTarget;
}

interface SlaAssuranceItem {
  id: string;
  name: Record<Language, string>;
  role: Record<Language, string>;
  quote: Record<Language, string>;
  metric: Record<Language, string>;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const FAQ_ITEMS: FAQItem[] = [
  {
    id: "faq-escrow-work",
    num: "01",
    category: "escrow",
    question: {
      en: "How does YeKis milestone escrow protect both clients and freelancers?",
      am: "የYeKis የምዕራፍ ኤስክሮ ደንበኞችን እና ባለሙያዎችን እንዴት ይጠብቃል?",
      om: "Iskuuroon boqonnaa YeKis maamiltootaa fi ogeeyyii akkamitti eega?",
      ti: "ኤስክሮ ምዕራፋት YeKis ንዓማዊልን ክኢላታትን ከመይ ይሕሉ?",
    },
    answer: {
      en: "Before work starts on any phase, the client funds that milestone in Ethiopian Birr (ETB). YeKis holds the funds separately from operating accounts and releases payment when deliverables are approved.",
      am: "ሥራ ከመጀመሩ በፊት ደንበኛው ክፍያውን በኢትዮጵያ ብር ወደ ኤስክሮ ያስገባል። YeKis ገንዘቡን ለብቻው ጠብቆ ስራው ሲጸድቅ ወዲያውኑ ይለቀዋል።",
      om: "Hojiin kamiyyuu osoo hin jalqabin dura, maamilli boqonnaa sana Birrii Itoophiyaan (ETB) kuusaa iskuurootti galcha. YeKis maallaqicha addatti eegee yeroo hojiin mirkanaa'u gadhiisa.",
      ti: "ስራሕ ቅድሚ ምጅማሩ ዓሚል ክፍሊት ብብር (ETB) ናብ ኤስክሮ የእቱ። YeKis ነቲ ገንዘብ ተፈልዩ ሓልዩ፣ ስራሕ ምስ ጸደቐ ይፍንዎ።",
    },
    highlight: {
      en: "Zero unpaid trial work and zero upfront deposit risk.",
      am: "ያለ ክፍያ የሚባክን ድካም እና የቅድመ ክፍያ ስጋት የለም።",
      om: "Hojii yaalii kaffaltii malee fi balaa kuusaa duraa hin qabu.",
      ti: "ብዘይ ክፍሊት ዝባኽን ስራሕን ስግኣት ቅድመ ክፍሊትን የለን።",
    },
    slaMetric: {
      en: "100% ESCROW BACKED",
      am: "100% በኤስክሮ የተጠበቀ",
      om: "100% ISKUUROON EEGAME",
      ti: "100% ብኤስክሮ ዝተሓለወ",
    },
    action: {
      page: "case-studies",
      label: {
        en: "See verified escrow case studies →",
        am: "የተረጋገጡ የሥራ ምሳሌዎችን ይመልከቱ →",
        om: "Qorannoowwan hojii mirkanaa'an ilaalaa →",
        ti: "ዝተረጋገጹ ኣብነታት ስራሕ ርኣዩ →",
      },
    },
  },
  {
    id: "faq-client-ghost",
    num: "02",
    category: "escrow",
    question: {
      en: "What happens if a client goes silent after I submit completed milestone files?",
      am: "ሥራዬን አጠናቅቄ ካስረከብኩ በኋላ ደንበኛው ምላሽ ባይሰጥ ምን ይሆናል?",
      om: "Ergan faayila hojii xumurame ergee booda maamilli yoo callise maaltu ta'a?",
      ti: "ዝተዛዘመ ስራሕ ምስ ኣረከብኩ ዓሚል ስቕ እንተበለ እንታይ ይኸውን?",
    },
    answer: {
      en: "Uploading deliverables starts a 120-hour (5-business-day) review timer. If the client neither approves nor requests a scope-backed revision before the clock ends, 100% of the milestone releases automatically to your wallet.",
      am: "ሥራዎን እንዳስረከቡ የ120 ሰዓታት (የ5 የሥራ ቀናት) የግምገማ ቆጣሪ ይጀምራል። ደንበኛው በጊዜው ምላሽ ካልሰጠ 100% ክፍያው በራስ-ሰር ወደ ዋሌትዎ ይለቀቃል።",
      om: "Faayiloota hojii erguun lakkooftuu gamaaggamaa sa'aatii 120 (guyyoota hojii 5) jalqabsiisa. Maamilli yoo hin mirkaneessine ykn sirreeffama hin gaafanne, kaffaltiin 100% ofumaan gara boorsaa keessaniitti gadhiifama.",
      ti: "ስራሕ ምስ ኣረከብኩም ናይ 120 ሰዓት (5 መዓልቲ ስራሕ) ቆጻሪ ግምገማ ይጅምር። ዓሚል ከይፈቐደ ወይ ምምሕያሽ ከይሓተተ እንተኣኺሉ፣ 100% ክፍሊት ብቐጥታ ናብ ዋሌትኩም ይፍኖ።",
    },
    highlight: {
      en: "120-Hour Auto-Release Covenant protects every delivered milestone.",
      am: "የ120 ሰዓት ራስ-ሰር የክፍያ መልቀቂያ ዋስትና እያንዳንዱን ሥራ ይጠብቃል።",
      om: "Waadaan Gadhiisa Ofumaa Sa'aatii 120 boqonnaa ergame hunda eega.",
      ti: "ውዕል ብቐጥታ መፍነዊ 120 ሰዓት ንነፍሲ ወከፍ ዝተረከበ ስራሕ ይሕሉ።",
    },
    slaMetric: {
      en: "120H AUTO-RELEASE",
      am: "የ120 ሰዓት ራስ-ሰር ክፍያ",
      om: "GADHIISA OFUMAA 120H",
      ti: "120 ሰዓት ብቐጥታ",
    },
  },
  {
    id: "faq-freelancer-disappears",
    num: "03",
    category: "escrow",
    question: {
      en: "What if a freelancer stops responding after I fund a milestone?",
      am: "ክፍያ ከፈጸምኩ በኋላ ባለሙያው ምላሽ ቢያቆምስ?",
      om: "Ergan boqonnaa kaffalee booda ogeessi yoo deebii dhabe hoo?",
      ti: "ክፍሊት ምስ ፈጸምኩ እቲ ክኢላ ድምጹ እንተኣጥፊኡኸ?",
    },
    answer: {
      en: "Your funded capital remains locked in escrow and is never sent to the freelancer until work is approved. If a contractor becomes unresponsive, open a dispute from your contract workspace so our team can resolve it, including issuing a full refund.",
      am: "ያስገቡት ገንዘብ ሥራው እስኪጸድቅ ድረስ በኤስክሮ ውስጥ ተይዞ ይቆያል እንጂ ለባለሙያው አይላክም። ባለሙያው ምላሽ ካቆመ ከውልዎ ገጽ ላይ ክርክር በመክፈት ሙሉ ገንዘብዎ እንዲመለስ ማድረግ ይችላሉ።",
      om: "Maallaqni galchitan hanga hojiin mirkanaa'utti iskuuroo keessatti qabama malee gara ogeessaatti hin ergamu. Ogeessi yoo deebii dhabe, bakka waliigaltee irraa falmii banaa; gareen keenya deebisa guutuu dabalatee furmaata kenna.",
      ti: "ዘእተኹምዎ ገንዘብ ስራሕ ክሳብ ዝጸድቕ ኣብ ኤስክሮ ተዓጽዩ ይጸንሕ እምበር ናብ ክኢላ ኣይልኣኽን። ክኢላ ምላሽ እንተኣቋሪጹ፣ ካብ መድረኽ ውዕልኩም ክትዕ ብምኽፋት ምሉእ ገንዘብኩም ክምለስ ይኽእል።",
    },
    highlight: {
      en: "Unapproved milestones remain 100% refundable through mediation.",
      am: "ያልጸደቁ የሥራ ምዕራፎች በሽምግልና 100% ሊመለሱ ይችላሉ።",
      om: "Boqonnaaleen hin mirkanaa'in karaa araaraan 100% deebi'uu danda'u.",
      ti: "ዘይጸደቑ ምዕራፋት ብዕርቂ 100% ክምለሱ ይኽእሉ።",
    },
    slaMetric: {
      en: "CLIENT REFUND GUARD",
      am: "የደንበኛ ተመላሽ ጥበቃ",
      om: "EEGUMSA DEEBISAA",
      ti: "ሓለዋ ምምላስ ክፍሊት",
    },
  },
  {
    id: "faq-milestone-edits",
    num: "04",
    category: "escrow",
    question: {
      en: "Can we add new milestones or adjust scope mid-project without restarting?",
      am: "ፕሮጀክቱ በመካከል ላይ እያለ አዲስ ምዕራፍ መጨመር ወይም ማስተካከል ይቻላል?",
      om: "Piroojektii gidduutti boqonnaa haaraa dabaluu ykn daangaa hojii jijjiiruun ni danda'amaa?",
      ti: "ፕሮጀክት ኣብ ማእከሉ ከሎ ሓድሽ ምዕራፍ ምውሳኽ ወይ ስፍሓት ስራሕ ምምዕርራይ ይከኣል ድዩ?",
    },
    answer: {
      en: "Yes. Either party can propose an Addendum Milestone inside the active contract ledger. Once agreed and funded via Telebirr, CBE Birr, or bank transfer, the new tranche joins the active escrow timeline.",
      am: "አዎ። ሁለቱም ወገኖች በንቁው ውል ውስጥ ተጨማሪ ምዕራፍ (Addendum Milestone) ማቅረብ ይችላሉ። ስምምነት ላይ ተደርሶ ክፍያው ሲፈጸም በቀጥታ ወደ ውሉ የኤስክሮ መስመር ይገባል።",
      om: "Eeyyee. Gareen kamiyyuu galmee waliigaltee hojjechaa jiru keessatti boqonnaa dabalataa dhiyeessuu danda'a. Akkuma Telebirr ykn baankiin kaffalameen tarree iskuurootti makama.",
      ti: "እወ። ዝኾነ ወገን ኣብ ውሽጢ ንጡፍ መዝገብ ውዕል ተወሳኺ ምዕራፍ ክሓትት ይኽእል። ብቴሌብር ወይ ባንኪ ምስ ተኸፍለ ናብ መስመር ኤስክሮ ይጽንበር።",
    },
    highlight: {
      en: "Supports projects from 5,000 ETB sprints to 2M+ ETB rollouts.",
      am: "ከ5,000 ብር እስከ 2 ሚሊዮን+ ብር ፕሮጀክቶችን በተለዋዋጭ ያስተናግዳል።",
      om: "Piroojektoota ETB 5,000 irraa hanga ETB 2M+ oliitiif hojjeta.",
      ti: "ካብ 5,000 ETB ክሳብ 2M+ ETB ንዝበጽሑ ፕሮጀክታት ይሰርሕ።",
    },
    slaMetric: {
      en: "DYNAMIC ADDENDUMS",
      am: "ተለዋዋጭ ማሻሻያዎች",
      om: "DABALATA HARIIROO",
      ti: "ተዓጻጻፊ ተወሳኺ ምዕራፍ",
    },
  },
  {
    id: "faq-fee-split",
    num: "05",
    category: "payouts",
    question: {
      en: "How much does YeKis charge, and are there any client deposit fees?",
      am: "የYeKis የአገልግሎት ክፍያ ስንት ነው? ከደንበኞች የሚቆረጥ ክፍያ አለ?",
      om: "Kaffaltiin tajaajilaa YeKis hammami? Maamila irraa kaffaltiin kuusaa jiraa?",
      ti: "ክፍሊት ኣገልግሎት YeKis ክንደይ እዩ? ካብ ዓሚል ዝኽፈል ክፍሊት ኣሎ ድዩ?",
    },
    answer: {
      en: "YeKis charges a 7% platform commission plus a 0.5% payment and disbursement provider fee — 7.5% all-in on released milestones — and 0% client deposit fee. Freelancers keep 92.5% of every contract with zero monthly subscriptions or hidden bidding fees.",
      am: "YeKis ከተለቀቀ የሥራ ምዕራፍ 7% የመድረክ ክፍያ እና 0.5% የክፍያና የገንዘብ ማከፋፈያ አገልግሎት ሰጪ ክፍያ — በአጠቃላይ 7.5% — ያስከፍላል፤ ከደንበኛው ግን 0% የቅድመ ክፍያ ይጠየቃል። ባለሙያዎች ያለምንም ወርሃዊ ክፍያ 92.5% ሙሉ በሙሉ ያገኛሉ።",
      om: "YeKis boqonnaa gadhiifame irraa kaffaltii waltajjii %7 fi kaffaltii dhiyeessaa kaffaltii fi hir'isaa %0.5 — walumaagalatti %7.5 — fudhata; maamila irraa kaffaltiin kuusaa 0% dha. Ogeeyyiin kaffaltii ji'aa tokko malee %92.5 ni argatu.",
      ti: "YeKis ካብ ዝተፈነወ ምዕራፍ ስራሕ 7% ክፍሊት መድረኽን 0.5% ናይ ክፍሊትን ምውጻእን ኣገልግሎት ወሃቢ ክፍሊትን — ብጠቕላላ 7.5% — ይወስድ፤ ካብ ዓሚል ግን 0% ናይ ምእታው ክፍሊት እዩ። ክኢላታት ብዘይ ወርሓዊ ክፍሊት 92.5% ይረኽቡ።",
    },
    highlight: {
      en: "0% client deposit fee and 92.5% freelancer take-home (7% + 0.5% all-in).",
      am: "0% የደንበኛ ክፍያ እና 92.5% የባለሙያ የተጣራ ገቢ (7% + 0.5%)።",
      om: "Kaffaltiin maamilaa 0% fi galiin ogeessaa %92.5 qulqulluu dha (7% + 0.5%).",
      ti: "0% ክፍሊት ዓሚልን 92.5% ጽሩይ እቶት ክኢላን (7% + 0.5%)።",
    },
    slaMetric: {
      en: "0% CLIENT · 7.5% ALL-IN FEE",
      am: "0% ደንበኛ · 7.5% ጠቅላላ ክፍያ",
      om: "0% MAAMILA · 7.5% WALIIGALA",
      ti: "0% ዓሚል · 7.5% ጠቕላላ ክፍሊት",
    },
    action: {
      page: "fees",
      label: {
        en: "Open interactive Fee Calculator →",
        am: "የክፍያ ማስያውን ይክፈቱ →",
        om: "Herregaa kaffaltii bani →",
        ti: "መስልሒ ክፍሊት ክፈቱ →",
      },
    },
  },
  {
    id: "faq-payout-rails",
    num: "06",
    category: "payouts",
    question: {
      en: "Which Ethiopian payment methods are supported for funding and withdrawals?",
      am: "ክፍያ ለመፈጸም እና ገንዘብ ለማውጣት የትኞቹ የኢትዮጵያ የክፍያ አማራጮች ይሠራሉ?",
      om: "Kaffaltii galchuu fi baasiif tooftaaleen kaffaltii Itoophiyaa kamfaatu hojjeta?",
      ti: "ክፍሊት ንምእታውን ንምውጻእን ኣየኖት መንገድታት ክፍሊት ኢትዮጵያ ይሰርሑ?",
    },
    answer: {
      en: "YeKis supports Telebirr, CBE Birr, Commercial Bank of Ethiopia RTGS, Awash Birr, Bank of Abyssinia, Dashen Amole, and Safaricom M-Pesa Ethiopia in 100% native ETB.",
      am: "YeKis ቴሌብር፣ ሲቢኢ ብር፣ የኢትዮጵያ ንግድ ባንክ (RTGS)፣ አዋሽ ብር፣ አቢሲኒያ ባንክ፣ ዳሽን አሞሌ እና ኤም-ፔሳ ኢትዮጵያን በሙሉ በብር ይደግፋል።",
      om: "YeKis Telebirr, CBE Birr, Baankii Daldala Itoophiyaa RTGS, Awash Birr, Bankii Abyssinia, Dashen Amole fi Safaricom M-Pesa Itoophiyaa guutummaatti ETB dhaan ni deeggara.",
      ti: "YeKis ቴሌብር፣ CBE ብር፣ ባንኪ ንግዲ ኢትዮጵያ RTGS፣ ኣዋሽ ብር፣ ባንኪ ኣቢሲንያ፣ ዳሽን ኣሞሌን M-Pesa ኢትዮጵያን 100% ብብር ይድግፍ።",
    },
    highlight: {
      en: "Median Telebirr & CBE Birr settlement time is under 45 seconds.",
      am: "የቴሌብር እና የCBE ብር ክፍያዎች በአማካይ ከ45 ሰከንድ ባነሰ ጊዜ ይደርሳሉ።",
      om: "Yeroon giddugaleessaa kaffaltii Telebirr & CBE Birr sekondii 45 gadi.",
      ti: "ማእከላይ ፍጥነት ክፍሊት ቴሌብርን CBE ብርን ትሕቲ 45 ካልኢት እዩ።",
    },
    slaMetric: {
      en: "< 45 SEC PAYOUT",
      am: "< 45 ሰከንድ ክፍያ",
      om: "< SEKONDII 45",
      ti: "< 45 ካልኢት ክፍሊት",
    },
  },
  {
    id: "faq-withdrawal-rules",
    num: "07",
    category: "payouts",
    question: {
      en: "When do released funds enter my wallet, and is there a minimum withdrawal?",
      am: "የተለቀቀ ክፍያ መቼ ወደ ዋሌቴ ይገባል? ዝቅተኛ የማውጣት ገደብ አለ?",
      om: "Maallaqni gadhiifame yoom boorsaa koo seena? Hangi baasuu xiqqaan jiraa?",
      ti: "ዝተፈነወ ክፍሊት መዓስ ናብ ዋሌተይ ይኣቱ? ዝተሓተ ናይ ምውጻእ መጠን ኣሎ ድዩ?",
    },
    answer: {
      en: "Funds move into your YeKis wallet the instant a client approves your milestone (or when the 120-hour review timer ends). Withdrawals require completed identity verification and carry a small minimum shown directly in your wallet before you confirm.",
      am: "ደንበኛው ሥራዎን እንዳጸደቀ ወይም የ120 ሰዓት ገደብ ሲያልቅ ገንዘቡ ወዲያውኑ ወደ YeKis ዋሌትዎ ይገባል። ገንዘብ ለማውጣት የማንነት ማረጋገጫ ያስፈልጋል፤ ዝቅተኛው የማውጣት መጠንም ከማረጋገጥዎ በፊት በዋሌትዎ ላይ በግልጽ ይታያል።",
      om: "Akkuma maamilli hojii keessan mirkaneesseen ykn yeroon sa'aatii 120 xumurameen maallaqni yeruma sana boorsaa YeKis keessanitti darba. Maallaqa baasuuf mirkaneessi eenyummaa ni barbaachisa; hangi xiqqaanis osoo hin mirkaneessin dura boorsaa keessatti mul'ata.",
      ti: "ዓሚል ስራሕኩም ምስ ኣጽደቐ ወይ ናይ 120 ሰዓት ግዜ ምስ ተወድአ እቲ ገንዘብ ብኡንብኡ ናብ ዋሌት YeKis ይኣቱ። ንምውጻእ ምርግጋጽ መንነት የድሊ፤ ዝተሓተ መጠን ድማ ቅድሚ ምጽዳቕኩም ኣብ ዋሌት ይርአ።",
    },
    highlight: {
      en: "Exact payout fees and minimums are shown before every withdrawal.",
      am: "ትክክለኛ የማውጫ ክፍያዎች እና ገደቦች ከእያንዳንዱ ግብይት በፊት ይታያሉ።",
      om: "Kaffaltii fi hangi xiqqaan baasii hunda dura sirriitti mul'atu.",
      ti: "ትኽክለኛ ክፍሊትን ዝተሓተ መጠንን ቅድሚ ነፍሲ ወከፍ ምውጻእ ይርአ።",
    },
    slaMetric: {
      en: "INSTANT WALLET CREDIT",
      am: "ወዲያውኑ ወደ ዋሌት",
      om: "KUUSAA BATTALAA",
      ti: "ቅጽበታዊ ናብ ዋሌት",
    },
  },
  {
    id: "faq-dispute-sla",
    num: "08",
    category: "disputes",
    question: {
      en: "How does the 48-hour multilingual dispute mediation process work?",
      am: "የ48 ሰዓት የሽምግልና እና የዳኝነት ሂደት እንዴት ይሠራል?",
      om: "Adeemsi araara falmii sa'aatii 48 afaanoota hedduun akkamitti hojjeta?",
      ti: "ናይ 48 ሰዓት መስርሕ ዕርቂ ክትዕ ከመይ ይሰርሕ?",
    },
    answer: {
      en: "First, parties have a short window to resolve scope notes directly. If unresolved, our Addis Ababa arbitration desk audits the signed milestone rubric, SHA-256 deliverable hashes, and workspace logs in Amharic and English, issuing a binding settlement within 48 hours.",
      am: "በመጀመሪያ ሁለቱ ወገኖች በቀጥታ እንዲስማሙ ዕድል ይሰጣል። ካልተስማሙ የአዲስ አበባ የሽምግልና ቡድናችን የተፈረመውን ውል፣ የSHA-256 የፋይል ማረጋገጫ እና የውይይት መዝገቦችን በአማርኛና በእንግሊዝኛ መርምሮ በ48 ሰዓት ውስጥ ውሳኔ ይሰጣል።",
      om: "Jalqaba gareewwan lamaan kallattiin akka waliigalan carraan ni kennama. Yoo hin furamne, waajjirri araara keenya Finfinnee waliigaltee mallattaa'e, haashii faayilii SHA-256 fi galmee hojii qoratee sa'aatii 48 keessatti murtoo kenna.",
      ti: "መጀመርታ ክልቲኦም ወገናት ብቐጥታ ክሰማምዑ ይፍትኑ። እንተዘይተፈቲሑ፣ ጉጅለ ዕርቅና ኣብ ኣዲስ ኣበባ ዝተፈረመ ውዕል፣ ሃሽ SHA-256ን መዝገብ ስራሕን መርሚሩ ኣብ 48 ሰዓት ቀያዲ ውሳነ ይህብ።",
    },
    highlight: {
      en: "99.4% dispute-free contract completion with 48h human mediation.",
      am: "99.4% የሚሆኑ ውሎች ያለ ክርክር ይጠናቀቃሉ፤ ክርክሮች በ48 ሰዓት ይፈታሉ።",
      om: "99.4% waliigalteewwanii falmii malee xumuramu; murtoon namaan sa'aatii 48 keessatti kennama.",
      ti: "99.4% ውዕላት ብዘይ ክትዕ ይዛዘሙ፤ ክትዓት ኣብ 48 ሰዓት ይፍትሑ።",
    },
    slaMetric: {
      en: "48H HUMAN REVIEW",
      am: "የ48 ሰዓት ግምገማ",
      om: "QORANNOO 48H",
      ti: "ገምጋም 48 ሰዓት",
    },
    action: {
      page: "case-studies",
      label: {
        en: "Inspect completed project dossiers →",
        am: "የተጠናቀቁ ፕሮጀክቶችን ይመልከቱ →",
        om: "Dookumentii piroojektoota xumuramanii ilaalaa →",
        ti: "ዝተዛዘሙ ፕሮጀክታት ርኣዩ →",
      },
    },
  },
  {
    id: "faq-getting-started",
    num: "09",
    category: "getting-started",
    question: {
      en: "How do I get started as a client or freelancer, and why is KYC required?",
      am: "እንደ ደንበኛ ወይም ባለሙያ እንዴት እጀምራለሁ? የማንነት ማረጋገጫ (KYC) ለምን ያስፈልጋል?",
      om: "Akka maamilaa ykn ogeessatti akkamittan jalqaba? Mirkaneessi eenyummaa (KYC) maaliif barbaachisa?",
      ti: "ከም ዓሚል ወይ ክኢላ ከመይ እጅምር? ምርግጋጽ መንነት (KYC) ስለምንታይ የድሊ?",
    },
    answer: {
      en: "Create an account as a Client, Freelancer, or Both, then complete quick identity verification (KYC). KYC protects both sides from impersonation and is required before posting jobs, submitting proposals, funding escrow, or withdrawing earnings.",
      am: "እንደ ደንበኛ፣ ባለሙያ ወይም ሁለቱም አካውንት ይፍጠሩና ፈጣን የማንነት ማረጋገጫ (KYC) ያጠናቅቁ። KYC ሁለቱንም ወገኖች ከማጭበርበር ይጠብቃል፤ ሥራ ለመለጠፍ፣ ፕሮፖዛል ለመላክ፣ ኤስክሮ ለመሙላት እና ገንዘብ ለማውጣት ያስፈልጋል።",
      om: "Akka Maamilaa, Ogeessaa ykn Lamaaniitti herrega banaatii mirkaneessa eenyummaa (KYC) saffisaa xumuraa. KYC gama lamaanuu ni eega; hojii maxxansuuf, yaada dhiyeessuuf, iskuuroo galchuu fi baasuuf dirqama.",
      ti: "ከም ዓሚል፣ ክኢላ ወይ ክልቲኡ ሕሳብ ከፊትኩም ቅልጡፍ ምርግጋጽ መንነት (KYC) ወድኡ። KYC ንኽልቲኦም ወገናት ይሕሉ፤ ስራሕ ንምልጣፍ፣ ሕቶ ንምቕራብ፣ ኤስክሮ ንምምላእን ገንዘብ ንምውጻእን የድሊ።",
    },
    highlight: {
      en: "One verified workspace supports hiring, freelancing, or both roles.",
      am: "አንድ የተረጋገጠ አካውንት መቅጠርን፣ መሥራትን ወይም ሁለቱንም ያስችላል።",
      om: "Herregni mirkanaa'e tokko qacaruu, hojjechuu ykn lamaanuu ni dandeessisa.",
      ti: "ሓደ ዝተረጋገጸ ሕሳብ ንምቑጻር፣ ንምስራሕ ወይ ንኽልቲኡ የገልግል።",
    },
    slaMetric: {
      en: "3-MIN ONBOARDING",
      am: "የ3 ደቂቃ ምዝገባ",
      om: "GALMEE DAQIIQAA 3",
      ti: "ምዝገባ 3 ደቒቕ",
    },
    action: {
      page: "about",
      label: {
        en: "Learn how YeKis works →",
        am: "ስለ YeKis የበለጠ ይወቁ →",
        om: "Waa'ee YeKis dabalataan baradhaa →",
        ti: "ብዛዕባ YeKis ዝያዳ ፍለጡ →",
      },
    },
  },
  {
    id: "faq-languages",
    num: "10",
    category: "getting-started",
    question: {
      en: "Can I use YeKis in Amharic, Afaan Oromoo, Tigrigna, or English?",
      am: "YeKisን በአማርኛ፣ በኦሮምኛ፣ በትግርኛ ወይም በእንግሊዝኛ መጠቀም እችላለሁ?",
      om: "YeKis Afaan Oromoo, Amaaraa, Tigriffaa yookiin Ingiliffaan fayyadamuu nan danda'aa?",
      ti: "YeKis ብትግርኛ፣ ብኣምሓርኛ፣ ብኦሮምኛ ወይ ብእንግሊዝኛ ክጥቀመሉ ይኽእል ድየ?",
    },
    answer: {
      en: "Yes. Every public page, workspace view, and checkout flow supports English, Amharic, Afaan Oromoo, and Tigrigna. Switch anytime using the language selector in the header or footer.",
      am: "አዎ። ሁሉም የYeKis ገጾች እና የሥራ መድረኮች በእንግሊዝኛ፣ በአማርኛ፣ በኦሮምኛ እና በትግርኛ ይሠራሉ። በማንኛውም ጊዜ ከራስጌው ወይም ከግርጌው ቋንቋ መቀየር ይችላሉ።",
      om: "Eeyyee. Fuulonni hundi fi bakki hojii Afaan Ingiliffaa, Amaaraa, Oromoo fi Tigriffaa ni deeggaru. Yeroo barbaaddanitti filannoo afaanii gubbaa ykn jala irraa jijjiiruu dandeessu.",
      ti: "እወ። ኩሎም ገጻትን መድረኻት ስራሕን YeKis ብእንግሊዝኛ፣ ብኣምሓርኛ፣ ብኦሮምኛን ብትግርኛን ይሰርሑ። ኣብ ላዕሊ ወይ ታሕቲ ዘሎ መምረጺ ቋንቋ ብምጥቃም ኣብ ዝደለኹምዎ ግዜ ቀይሩ።",
    },
    highlight: {
      en: "Full 4-language platform and multilingual support desk.",
      am: "ሙሉ ባለ 4 ቋንቋ መድረክ እና የደንበኞች ድጋፍ።",
      om: "Waltajjii afaan 4 guutuu fi deeggarsa afaanota hedduu.",
      ti: "ምሉእ ብ4 ቋንቋታት ዝሰርሕ መድረኽን ደገፍ ዓማዊልን።",
    },
    slaMetric: {
      en: "EN · አማ · OM · ትግ",
      am: "EN · አማ · OM · ትግ",
      om: "EN · አማ · OM · ትግ",
      ti: "EN · አማ · OM · ትግ",
    },
  },
  {
    id: "faq-fayda-kyc",
    num: "11",
    category: "verification",
    question: {
      en: "Do I need a Fayda National ID or Trade License to join YeKis?",
      am: "በYeKis ለመመዝገብ የፋይዳ ብሔራዊ መታወቂያ ወይም የንግድ ፈቃድ ያስፈልገኛል?",
      om: "YeKis tti makamuuf Waraqaa Eenyummaa Biyyaalessaa Fayda ykn Hayyama Daldalaa nan barbaachisaa?",
      ti: "ኣብ YeKis ንምምዝጋብ ብሄራዊ መታወቂያ ፋይዳ ወይ ፍቓድ ንግዲ የድልየኒ ድዩ?",
    },
    answer: {
      en: "Individuals verify using Fayda National ID (FAN), Kebele ID, or Passport. Most checks complete within minutes, while manual reviews can take up to 48 hours. Registered businesses can also attach their TIN and Trade License for higher limits.",
      am: "የግል ተጠቃሚዎች በፋይዳ ብሔራዊ መታወቂያ (FAN)፣ በቀበሌ መታወቂያ ወይም በፓስፖርት ማረጋገጥ ይችላሉ። አብዛኛው በደቂቃዎች ሲጠናቀቅ የእጅ ግምገማ እስከ 48 ሰዓት ሊወስድ ይችላል። ድርጅቶች TIN እና የንግድ ፈቃድ ማያያዝ ይችላሉ።",
      om: "Namoonni dhuunfaa Fayda (FAN), Waraqaa Ganda ykn Paaspoortiin mirkanaa'u. Hedduun daqiiqaa keessatti xumuramu; gamaaggamni harkaas hanga sa'aatii 48 fudhachuu danda'a. Dhaabbileen TIN fi Hayyama Daldalaa dhiyeessu.",
      ti: "ውልቀ ሰባት ብፋይዳ (FAN)፣ መታወቂያ ቀበሌ ወይ ፓስፖርት ይረጋገጹ። መብዛሕትኡ ኣብ ደቓይቕ ይዛዘም፤ ብኢድ ዝምርመር ክሳብ 48 ሰዓት ክወስድ ይኽእል። ትካላት TINን ፍቓድ ንግድን ከተሓሕዛ ይኽእላ።",
    },
    highlight: {
      en: "Verified identity badges build immediate trust on proposals and briefs.",
      am: "የተረጋገጠ ማንነት በፕሮፖዛሎች እና በሥራ ማስታወቂያዎች ላይ ፈጣን እምነት ይገነባል።",
      om: "Mallattoon eenyummaa mirkanaa'e amanamummaa battalaa ijaara.",
      ti: "ዝተረጋገጸ መለለዪ ኣብ ሕቶታት ስራሕን መላለዪን ቅጽበታዊ እምነት ይሃንጽ።",
    },
    slaMetric: {
      en: "FAYDA & TIN KYC",
      am: "ፋይዳ እና TIN KYC",
      om: "KYC FAYDA & TIN",
      ti: "ፋይዳን TINን KYC",
    },
  },
  {
    id: "faq-erca-tax",
    num: "12",
    category: "verification",
    question: {
      en: "Does YeKis generate ERCA-compliant VAT and Withholding Tax certificates?",
      am: "YeKis ለገቢዎች ሚኒስቴር (ERCA) የሚሆን የ15% ቫት እና የዊዝሆልዲንግ ታክስ ሰነድ ያዘጋጃል?",
      om: "YeKis waraqaa ragaa VAT fi Gibira Qabamu (Withholding Tax) ERCA waliin walsimu ni qopheessaa?",
      ti: "YeKis ምስ ERCA ዝሰማማዕ ወረቐት ቫትን ዝተሓዝ ግብርን (Withholding) የዳሉ ድዩ?",
    },
    answer: {
      en: "Yes. Our fiscal engine automatically calculates optional 15% VAT and statutory withholding tax on contracts above 10,000 ETB — 3% where the freelancer holds a TIN, 30% where they do not — issuing downloadable PDF invoices and vouchers.",
      am: "አዎ። ሲስተሙ አማራጭ የ15% ቫት እና ከ10,000 ብር በላይ ለሆኑ ውሎች ሕጋዊ የዊዝሆልዲንግ ታክስ (TIN ላለው ባለሙያ 3%፣ ከሌለው 30%) አስልቶ የሚወርዱ የPDF ደረሰኞችን ያዘጋጃል።",
      om: "Eeyyee. Sirni herregaa keenya waliigaltee ETB 10,000 oliitiif VAT %15 fi gibira qabamu (ogeessa TIN qabuuf %3, kan hin qabneef %30) ofumaan herregee nagahee PDF qopheessa.",
      ti: "እወ። ስርዓት ሕሳብና ልዕሊ 10,000 ETB ንዝኾኑ ውዕላት 15% ቫትን ሕጋዊ ዝተሓዝ ግብርን (TIN ንዘለዎ ክኢላ 3%፣ ንዘይብሉ 30%) ብቐጥታ ኣስሊሑ PDF ደረሰኛት የዳሉ።",
    },
    highlight: {
      en: "Audit-ready Ethiopian VAT & Withholding Tax PDF vouchers.",
      am: "ለኦዲት ዝግጁ የሆኑ የኢትዮጵያ ቫት እና ዊዝሆልዲንግ ታክስ PDF ሰነዶች።",
      om: "Nagaheewwan PDF VAT fi Gibira Qabamu Itoophiyaa oodiitiif qophaa'an.",
      ti: "ንኦዲት ድሉዋት ዝኾኑ ናይ ኢትዮጵያ ቫትን ዝተሓዝ ግብርን PDF ሰነዳት።",
    },
    slaMetric: {
      en: "15% VAT · 3% / 30% WHT",
      am: "15% ቫት · 3% / 30% WHT",
      om: "VAT 15% · WHT 3% / 30%",
      ti: "15% ቫት · 3% / 30% WHT",
    },
    action: {
      page: "fees",
      label: {
        en: "Preview VAT & Withholding in Fee Calculator →",
        am: "ቫት እና ዊዝሆልዲንግን በክፍያ ማስያ ይመልከቱ →",
        om: "Herregaa keessatti VAT fi WHT ilaalaa →",
        ti: "ቫትን WHTን ኣብ መስልሒ ክፍሊት ርኣዩ →",
      },
    },
  },
];

const SLA_ASSURANCES: SlaAssuranceItem[] = [
  {
    id: "sla-auto",
    name: {
      en: "120-Hour Auto-Release",
      am: "የ120 ሰዓት ራስ-ሰር ክፍያ",
      om: "Gadhiisa Ofumaa Sa'aatii 120",
      ti: "ብቐጥታ መፍነዊ 120 ሰዓት",
    },
    role: {
      en: "FREELANCER PROTECTION COVENANT · CLAUSE 04",
      am: "የባለሙያዎች ጥበቃ ቃል ኪዳን · አንቀጽ 04",
      om: "WAADAA EEGUMSA OGEEYYII · KEEWWATA 04",
      ti: "ውዕል ሓለዋ ክኢላታት · ዓንቀጽ 04",
    },
    quote: {
      en: "Silent clients can never trap completed work in limbo—verified milestone uploads release automatically at hour 120.",
      am: "ምላሽ የማይሰጡ ደንበኞች የተጠናቀቀ ሥራን ማገድ አይችሉም—የተረጋገጡ የሥራ ምዕራፎች በ120ኛው ሰዓት በራስ-ሰር ይለቀቃሉ።",
      om: "Maamiltoonni callisan hojii xumurame hidhuu hin danda'an—hojiin ergame sa'aatii 120ffaa irratti ofumaan gadhiifama.",
      ti: "ስቕ ዝበሉ ዓማዊል ዝተዛዘመ ስራሕ ክዓግቱ ኣይክእሉን—ዝተረጋገጸ ስራሕ ኣብ 120 ሰዓት ብቐጥታ ይፍኖ።",
    },
    metric: {
      en: "100% ON-TIME",
      am: "100% በሰዓቱ",
      om: "100% YEROOTTI",
      ti: "100% ኣብ ግዜኡ",
    },
  },
  {
    id: "sla-mediation",
    name: {
      en: "48-Hour Human Arbitration",
      am: "የ48 ሰዓት የሰው ሽምግልና",
      om: "Araara Namaa Sa'aatii 48",
      ti: "ናይ 48 ሰዓት ሰብኣዊ ዕርቂ",
    },
    role: {
      en: "ADDIS ABABA DISPUTE DESK · MULTILINGUAL PANEL",
      am: "የአዲስ አበባ የክርክር ቢሮ · ባለብዙ ቋንቋ ፓነል",
      om: "WAAJJIRA FALMII FINFINNEE · GAREE AFAANOOTAA",
      ti: "ቤት ጽሕፈት ክትዕ ኣዲስ ኣበባ · ብዙሕ ቋንቋ ጉጅለ",
    },
    quote: {
      en: "Senior Ethiopian engineering, design, and legal mediators inspect your signed scope and SHA-256 artifacts to issue a binding ETB split within 48 hours.",
      am: "ከፍተኛ የኢትዮጵያ የኢንጂነሪንግ፣ የዲዛይን እና የሕግ አሸማጋዮች የተፈረመውን ውል እና የSHA-256 ማስረጃዎችን መርምረው በ48 ሰዓት ውስጥ ውሳኔ ይሰጣሉ።",
      om: "Araarsitoonni olaanoon injinariingii, dizaayinii fi seeraa Itoophiyaa waliigaltee fi ragaalee SHA-256 qoratanii sa'aatii 48 keessatti murtoo kenna.",
      ti: "ላዕለዎት ኢትዮጵያውያን ሽማግለታት ኢንጂነሪንግ፣ ዲዛይንን ሕግን ዝተፈረመ ውዕልን መርትዖ SHA-256ን መርሚሮም ኣብ 48 ሰዓት ውሳነ ይህቡ።",
    },
    metric: {
      en: "48H BINDING SLA",
      am: "የ48 ሰዓት ቀያዲ SLA",
      om: "SLA MURTII 48H",
      ti: "ቀያዲ SLA 48 ሰዓት",
    },
  },
  {
    id: "sla-ringfence",
    name: {
      en: "1:1 Escrow Custody",
      am: "1:1 የኤስክሮ ጥበቃ",
      om: "Eegumsa Iskuuroo 1:1",
      ti: "1:1 ሓለዋ ኤስክሮ",
    },
    role: {
      en: "CAPITAL RINGFENCING · SEGREGATED CUSTODY",
      am: "የገንዘብ ጥበቃ · የተለየ የአደራ ሂሳብ",
      om: "EEGUMSA MAALLAQAA · HERREGA QOPHAA",
      ti: "ሓለዋ ርእሰ-ማል · ዝተፈልየ ሕሳብ",
    },
    quote: {
      en: "Every Ethiopian Birr locked in a YeKis contract sits 1:1 in segregated escrow accounts—ready for instant Telebirr or CBE Birr settlement.",
      am: "በYeKis ውል ውስጥ የተቀመጠ እያንዳንዱ ብር 1:1 በተለየ የባንክ የአደራ ሂሳብ ይጠበቃል—ለፈጣን የቴሌብር ወይም የCBE ብር ክፍያ ዝግጁ።",
      om: "Birriin Itoophiyaa waliigaltee YeKis keessatti qabame hundi 1:1 herrega amanamaa qophaa keessatti eegama—kaffaltii Telebirr ykn CBE Birr battalaaf qophii dha.",
      ti: "ኣብ ውዕል YeKis ዝተዓጽወ ነፍሲ ወከፍ ብር 1:1 ኣብ ዝተፈልየ ናይ ሓደራ ሕሳብ ይሕሎ—ንቅልጡፍ ክፍሊት ቴሌብር ወይ CBE ብር ድሉው።",
    },
    metric: {
      en: "1:1 ETB RESERVE",
      am: "1:1 የብር መጠባበቂያ",
      om: "KUUSAA ETB 1:1",
      ti: "1:1 መጠባበቒ ETB",
    },
  },
];

const FAQ_COPY: Record<
  Language,
  {
    home: string;
    faqBreadcrumb: string;
    categoryLabels: Record<"all" | FAQCategoryId, string>;
    categoryGroupAria: string;
    heroLine1: string;
    heroBrace: string;
    heroSubtitle: string;
    browseQuestionsBtn: string;
    viewFeesBtn: string;
    askSupportBtn: string;
    questionsKicker: string;
    questionsHeading: string;
    searchLabel: string;
    searchPlaceholder: string;
    clear: string;
    pressSlash: string;
    expandAll: string;
    collapseAll: string;
    showingCount: (shown: number, total: number, categoryLabel?: string) => string;
    emptyTitle: (query: string) => string;
    emptyDescAll: string;
    emptyDescFiltered: (categoryLabel: string) => string;
    showAllMatchesBtn: (count: number) => string;
    resetFiltersBtn: string;
    covenantsKicker: string;
    readDossiers: string;
    liveDeskKicker: string;
    outroTitle: string;
    askSupport: string;
    startContract: string;
  }
> = {
  en: {
    home: "Home",
    faqBreadcrumb: "FAQ",
    categoryLabels: {
      all: "All",
      "getting-started": "Getting Started",
      escrow: "Escrow & Safety",
      payouts: "Payouts & Fees",
      disputes: "Disputes",
      verification: "Fayda & Tax",
    },
    categoryGroupAria: "Filter FAQ questions by topic",
    heroLine1: "Frequently Asked",
    heroBrace: "{Questions}",
    heroSubtitle:
      "Direct answers on milestone escrow, Telebirr & CBE Birr payouts, platform fees, Fayda verification, and 48-hour mediation.",
    browseQuestionsBtn: "Browse questions ↓",
    viewFeesBtn: "Fee Calculator ↗",
    askSupportBtn: "Ask Support Desk ↗",
    questionsKicker: "ANSWERS & CLAUSES",
    questionsHeading: "Search or pick a topic",
    searchLabel: "Search frequently asked questions",
    searchPlaceholder: "Search Telebirr, 7% fee, 120h auto-release, Fayda ID, VAT...",
    clear: "Clear",
    pressSlash: "Press /",
    expandAll: "Expand all answers",
    collapseAll: "Collapse all answers",
    showingCount: (shown, total, categoryLabel) =>
      categoryLabel
        ? `Showing ${shown} of ${total} questions in ${categoryLabel}`
        : `Showing ${shown} of ${total} questions`,
    emptyTitle: (query) =>
      query.trim()
        ? `No questions matched "${query.trim()}"`
        : "No questions in this view",
    emptyDescAll:
      "Try keywords like escrow, Telebirr, 7% fee, Fayda, or ask our support desk directly.",
    emptyDescFiltered: (categoryLabel) =>
      `No matches were found inside "${categoryLabel}". You can check all topics or reset your search.`,
    showAllMatchesBtn: (count) => `Show ${count} matches across all topics`,
    resetFiltersBtn: "Clear search & show all",
    covenantsKicker: "PLATFORM GUARANTEES",
    readDossiers: "Read verified escrow case studies ↗",
    liveDeskKicker: "LIVE SUPPORT DESK",
    outroTitle: "Still have a question before starting?",
    askSupport: "Ask Support Desk ↗",
    startContract: "Get Started",
  },
  am: {
    home: "መነሻ",
    faqBreadcrumb: "ተደጋጋሚ ጥያቄዎች",
    categoryLabels: {
      all: "ሁሉም",
      "getting-started": "አጀማመር",
      escrow: "ኤስክሮ እና ደህንነት",
      payouts: "ክፍያዎች እና ዋጋ",
      disputes: "ሽምግልና",
      verification: "ፋይዳ እና ታክስ",
    },
    categoryGroupAria: "ጥያቄዎችን በምድብ ያጣሩ",
    heroLine1: "በተደጋጋሚ የሚጠየቁ",
    heroBrace: "{ጥያቄዎች}",
    heroSubtitle:
      "ስለ ኤስክሮ ጥበቃ፣ ስለ ቴሌብር እና ሲቢኢ ብር ክፍያዎች፣ ስለ 7% ክፍያ፣ ስለ ፋይዳ ማረጋገጫ እና ስለ 48 ሰዓት ሽምግልና ቀጥተኛ መልሶች።",
    browseQuestionsBtn: "ጥያቄዎችን ይመልከቱ ↓",
    viewFeesBtn: "የክፍያ ማስያ ↗",
    askSupportBtn: "ድጋፍ ይጠይቁ ↗",
    questionsKicker: "ጥያቄዎች እና መልሶች",
    questionsHeading: "ይፈልጉ ወይም ምድብ ይምረጡ",
    searchLabel: "በተደጋጋሚ የሚጠየቁ ጥያቄዎችን ይፈልጉ",
    searchPlaceholder: "ቴሌብር፣ 7% ክፍያ፣ 120 ሰዓት፣ ፋይዳ ወይም ቫት ይፈልጉ...",
    clear: "አጽዳ",
    pressSlash: "/ ይጫኑ",
    expandAll: "ሁሉንም መልሶች ክፈት",
    collapseAll: "ሁሉንም መልሶች ዝጋ",
    showingCount: (shown, total, categoryLabel) =>
      categoryLabel
        ? `በ"${categoryLabel}" ውስጥ ከ${total} ጥያቄዎች ${shown} እየታዩ ነው`
        : `ከ${total} ጥያቄዎች ${shown} እየታዩ ነው`,
    emptyTitle: (query) =>
      query.trim()
        ? `ለ"${query.trim()}" የሚዛመድ ጥያቄ አልተገኘም`
        : "በዚህ ምድብ ውስጥ ጥያቄ የለም",
    emptyDescAll:
      "እንደ ኤስክሮ፣ ቴሌብር፣ 7% ክፍያ ወይም ፋይዳ ያሉ ቃላትን ይሞክሩ ወይም የድጋፍ ቡድናችንን ይጠይቁ።",
    emptyDescFiltered: (categoryLabel) =>
      `በ"${categoryLabel}" ውስጥ ምንም ውጤት አልተገኘም። ሁሉንም ምድቦች ማየት ወይም ፍለጋውን ማጽዳት ይችላሉ።`,
    showAllMatchesBtn: (count) => `በሁሉም ምድቦች የተገኙ ${count} ውጤቶችን አሳይ`,
    resetFiltersBtn: "ፍለጋውን አጽዳና ሁሉንም አሳይ",
    covenantsKicker: "የመድረኩ ዋስትናዎች",
    readDossiers: "የተረጋገጡ የሥራ ምሳሌዎችን ይመልከቱ ↗",
    liveDeskKicker: "ቀጥታ የድጋፍ ቢሮ",
    outroTitle: "ከመጀመርዎ በፊት ተጨማሪ ጥያቄ አለዎት?",
    askSupport: "ድጋፍ ይጠይቁ ↗",
    startContract: "አሁን ይጀምሩ",
  },
  om: {
    home: "Mana",
    faqBreadcrumb: "Gaaffilee",
    categoryLabels: {
      all: "Hunda",
      "getting-started": "Jalqabuu",
      escrow: "Iskuuroo & Nageenya",
      payouts: "Kaffaltii & Gatii",
      disputes: "Araara",
      verification: "Fayda & Gibira",
    },
    categoryGroupAria: "Gaaffilee mata dureedhaan calali",
    heroLine1: "Gaaffilee Yeroo Baay'ee",
    heroBrace: "{Gaafataman}",
    heroSubtitle:
      "Deebii kallattii waa'ee iskuuroo boqonnaa, kaffaltii Telebirr fi CBE Birr, kaffaltii tajaajilaa 7%, mirkaneessa Fayda fi araara sa'aatii 48.",
    browseQuestionsBtn: "Gaaffilee ilaali ↓",
    viewFeesBtn: "Herregaa Kaffaltii ↗",
    askSupportBtn: "Deeggarsa Gaafadhu ↗",
    questionsKicker: "DEEBIIWWAN & SEERA",
    questionsHeading: "Barbaadi ykn mata duree filadhu",
    searchLabel: "Gaaffilee yeroo baay'ee gaafataman barbaadi",
    searchPlaceholder: "Telebirr, kaffaltii 7%, sa'aatii 120, Fayda, VAT barbaadi...",
    clear: "Haqi",
    pressSlash: "/ tuqi",
    expandAll: "Deebiiwwan hunda bani",
    collapseAll: "Deebiiwwan hunda cufi",
    showingCount: (shown, total, categoryLabel) =>
      categoryLabel
        ? `Mata duree ${categoryLabel} keessaa gaaffilee ${total} irraa ${shown} mul'ataa jiru`
        : `Gaaffilee ${total} keessaa ${shown} mul'ataa jiru`,
    emptyTitle: (query) =>
      query.trim()
        ? `Gaaffiin "${query.trim()}" waliin walsimu hin argamne`
        : "Gaaffiin bakka kanatti hin jiru",
    emptyDescAll:
      "Jechoota akka iskuuroo, Telebirr, kaffaltii 7%, Fayda yaalaa yookiin deeggarsa keenya kallattiin gaafadhaa.",
    emptyDescFiltered: (categoryLabel) =>
      `Mata duree "${categoryLabel}" keessatti bu'aan hin argamne. Mata dureewwan hunda ilaaluu yookiin barbaacha haquu dandeessu.`,
    showAllMatchesBtn: (count) => `Bu'aa ${count} mata duree hunda keessaa agarsiisi`,
    resetFiltersBtn: "Barbaacha haqiitii hunda agarsiisi",
    covenantsKicker: "WAADAAWWAN WALTAAJII",
    readDossiers: "Qorannoowwan hojii mirkanaa'an dubbisi ↗",
    liveDeskKicker: "GARGAARSA KALLATTII",
    outroTitle: "Osoo hin jalqabin dura gaaffii biraa qabduu?",
    askSupport: "Deeggarsa Gaafadhu ↗",
    startContract: "Amma Jalqabi",
  },
  ti: {
    home: "መበገሲ",
    faqBreadcrumb: "ሕቶታት",
    categoryLabels: {
      all: "ኩሉ",
      "getting-started": "ምጅማር",
      escrow: "ኤስክሮን ውሕስነትን",
      payouts: "ክፍሊታትን ዋጋን",
      disputes: "ዕርቂ",
      verification: "ፋይዳን ግብርን",
    },
    categoryGroupAria: "ሕቶታት ብዓውዲ ፍለዩ",
    heroLine1: "ብተደጋጋሚ ዝሕተቱ",
    heroBrace: "{ሕቶታት}",
    heroSubtitle:
      "ብዛዕባ ኤስክሮ ምዕራፋት፣ ክፍሊት ቴሌብርን CBE ብርን፣ 7% ክፍሊት መድረኽ፣ ምርግጋጽ ፋይዳን ዕርቂ 48 ሰዓትን ቀጥታዊ መልስታት።",
    browseQuestionsBtn: "ሕቶታት ርኣዩ ↓",
    viewFeesBtn: "መስልሒ ክፍሊት ↗",
    askSupportBtn: "ደገፍ ሕተቱ ↗",
    questionsKicker: "መልስታትን ዓንቀጻትን",
    questionsHeading: "ድለዩ ወይ ዓውዲ ምረጹ",
    searchLabel: "ብተደጋጋሚ ዝሕተቱ ሕቶታት ድለዩ",
    searchPlaceholder: "ቴሌብር፣ 7% ክፍሊት፣ 120 ሰዓት፣ ፋይዳ ወይ ቫት ድለዩ...",
    clear: "ኣጽሪ",
    pressSlash: "/ ጠውቑ",
    expandAll: "ኩሎም መልስታት ክፈት",
    collapseAll: "ኩሎም መልስታት ዕጾ",
    showingCount: (shown, total, categoryLabel) =>
      categoryLabel
        ? `ኣብ "${categoryLabel}" ካብ ${total} ሕቶታት ${shown} ይርኣዩ ኣለዉ`
        : `ካብ ${total} ሕቶታት ${shown} ይርኣዩ ኣለዉ`,
    emptyTitle: (query) =>
      query.trim()
        ? `ምስ "${query.trim()}" ዝመሳሰል ሕቶ ኣይተረኽበን`
        : "ኣብዚ ዓውዲ ሕቶ የለን",
    emptyDescAll:
      "ከም ኤስክሮ፣ ቴሌብር፣ 7% ክፍሊት ወይ ፋይዳ ዝኣመሰሉ ቃላት ፈትኑ ወይ ንጋንታ ደገፍና ብቐጥታ ሕተቱ።",
    emptyDescFiltered: (categoryLabel) =>
      `ኣብ "${categoryLabel}" ውጽኢት ኣይተረኽበን። ኩሎም ዓውድታት ክትርእዩ ወይ ምድላይ ከተጽርዩ ትኽእሉ።`,
    showAllMatchesBtn: (count) => `ካብ ኩሎም ዓውድታት ${count} ውጽኢታት ኣርኢ`,
    resetFiltersBtn: "ምድላይ ኣጽሪኻ ኩሉ ኣርኢ",
    covenantsKicker: "ውዕላት ሓለዋ መድረኽ",
    readDossiers: "ዝተረጋገጹ ኣብነታት ስራሕ ኣንብቡ ↗",
    liveDeskKicker: "ቀጥታዊ ደገፍ",
    outroTitle: "ቅድሚ ምጅማርኩም ካልእ ሕቶ ኣለኩም ድዩ?",
    askSupport: "ደገፍ ሕተቱ ↗",
    startContract: "ሕጂ ጀምሩ",
  },
};

const CATEGORIES: ("all" | FAQCategoryId)[] = [
  "all",
  "getting-started",
  "escrow",
  "payouts",
  "disputes",
  "verification",
];

function itemMatchesQuery(item: FAQItem, needle: string): boolean {
  if (!needle) return true;
  const fields = [
    item.question.en,
    item.answer.en,
    item.highlight.en,
    item.question.am,
    item.answer.am,
    item.highlight.am,
    item.question.om,
    item.answer.om,
    item.highlight.om,
    item.question.ti,
    item.answer.ti,
    item.highlight.ti,
  ];
  return fields.some((text) => text.toLowerCase().includes(needle));
}

export function FAQPage({ onNavigate, onStart }: FAQPageProps) {
  const { language } = useI18n();
  const lang: Language = language;
  const copy = FAQ_COPY[lang] ?? FAQ_COPY.en;
  const [activeCategory, setActiveCategory] = useState<"all" | FAQCategoryId>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set(["faq-escrow-work"]));
  const [activeSlaIdx, setActiveSlaIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const questionsSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    window.scrollTo?.(0, 0);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement !== searchInputRef.current) {
        const el = document.activeElement as HTMLElement | null;
        const tag = el?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && !el?.isContentEditable) {
          e.preventDefault();
          searchInputRef.current?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const needle = searchQuery.trim().toLowerCase();

  const allCategoryMatches = useMemo(
    () => FAQ_ITEMS.filter((item) => itemMatchesQuery(item, needle)),
    [needle],
  );

  const filteredFaqs = useMemo(() => {
    return allCategoryMatches.filter(
      (item) => activeCategory === "all" || item.category === activeCategory,
    );
  }, [allCategoryMatches, activeCategory]);

  const categoryCounts = useMemo(() => {
    const counts: Record<"all" | FAQCategoryId, number> = {
      all: allCategoryMatches.length,
      "getting-started": 0,
      escrow: 0,
      payouts: 0,
      disputes: 0,
      verification: 0,
    };
    for (const item of allCategoryMatches) {
      counts[item.category] += 1;
    }
    return counts;
  }, [allCategoryMatches]);

  const allFilteredOpen =
    filteredFaqs.length > 0 && filteredFaqs.every((item) => openIds.has(item.id));

  const handleToggleAll = () => {
    if (filteredFaqs.length === 0) return;
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (allFilteredOpen) {
        for (const item of filteredFaqs) next.delete(item.id);
      } else {
        for (const item of filteredFaqs) next.add(item.id);
      }
      return next;
    });
  };

  const handleDetailsToggle = (id: string, isNowOpen: boolean) => {
    setOpenIds((prev) => {
      const wasOpen = prev.has(id);
      if (wasOpen === isNowOpen) return prev;
      const next = new Set(prev);
      if (isNowOpen) {
        next.add(id);
        events.faqExpanded(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const resetFilters = () => {
    setSearchQuery("");
    setActiveCategory("all");
  };

  const scrollToQuestions = () => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    questionsSectionRef.current?.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
    });
  };

  const activeSla = SLA_ASSURANCES[activeSlaIdx] ?? SLA_ASSURANCES[0];

  return (
    <div className="yk-v2 yk-v2-subpage yk-cs-studio">
      {/* ================================================================
          BAND 1 — COMPACT DARK OBSIDIAN STUDIO HERO (#070a08)
          ================================================================ */}
      <section className="cs-hero-band cs-faq-hero-band">
        <div className="cs-band-inner">
          <StudioBreadcrumb
            items={[
              {
                label: copy.home,
                onClick: () => onNavigate?.("home"),
              },
              {
                label: copy.faqBreadcrumb,
                onClick:
                  activeCategory !== "all"
                    ? () => setActiveCategory("all")
                    : undefined,
                active: activeCategory === "all",
              },
              ...(activeCategory !== "all"
                ? [
                    {
                      label: copy.categoryLabels[activeCategory],
                      active: true,
                    },
                  ]
                : []),
            ]}
          />

          <motion.div
            className="cs-hero-top"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
          >
            <h1 className="cs-hero-display">
              {copy.heroLine1}{" "}
              <span className="cs-hero-brace">{copy.heroBrace}</span>
            </h1>
            <p className="cs-faq-hero-sub">{copy.heroSubtitle}</p>

            <div className="cs-faq-hero-actions">
              <button
                type="button"
                className="cs-faq-hero-btn cs-faq-hero-btn--primary"
                onClick={scrollToQuestions}
              >
                {copy.browseQuestionsBtn}
              </button>
              <button
                type="button"
                className="cs-faq-hero-btn cs-faq-hero-btn--ghost"
                onClick={() => onNavigate?.("fees")}
              >
                {copy.viewFeesBtn}
              </button>
              <button
                type="button"
                className="cs-faq-hero-btn cs-faq-hero-btn--ghost"
                onClick={() => openSupportChat()}
              >
                {copy.askSupportBtn}
              </button>
            </div>
          </motion.div>
        </div>
      </section>

      {/* ================================================================
          BAND 2 — UNIFIED SEARCH, TOPIC FILTERS & ACCESSIBLE Q&A ACCORDION
          ================================================================ */}
      <section
        className="cs-works-band"
        id="faq-questions"
        ref={questionsSectionRef}
        aria-labelledby="faq-questions-heading"
      >
        <div className="cs-band-inner">
          <div className="cs-faq-shell">
            <div className="cs-faq-header-row">
              <div>
                <span className="cs-kicker" style={{ color: "#0b0f0c" }}>
                  {"{"} {copy.questionsKicker} {"}"}
                </span>
                <h2 id="faq-questions-heading" className="cs-faq-section-title">
                  {copy.questionsHeading}
                </h2>
              </div>
            </div>

            {/* Search bar directly above the questions so results update in view */}
            <div className="cs-search-shell">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#3f7720"
                strokeWidth="2.2"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
              </svg>
              <label htmlFor="faq-search-input" className="visually-hidden">
                {copy.searchLabel}
              </label>
              <input
                id="faq-search-input"
                ref={searchInputRef}
                type="search"
                className="cs-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && searchQuery) {
                    e.preventDefault();
                    setSearchQuery("");
                  }
                }}
                placeholder={copy.searchPlaceholder}
                autoComplete="off"
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="cs-search-kbd"
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                >
                  {copy.clear}
                </button>
              ) : (
                <span className="cs-search-kbd" aria-hidden="true">
                  {copy.pressSlash}
                </span>
              )}
            </div>

            {/* Category filter buttons */}
            <div
              className="cs-faq-filter-bar"
              role="group"
              aria-label={copy.categoryGroupAria}
            >
              {CATEGORIES.map((catId) => {
                const isSelected = activeCategory === catId;
                return (
                  <button
                    key={catId}
                    type="button"
                    className="cs-faq-filter-btn"
                    aria-pressed={isSelected}
                    onClick={() => setActiveCategory(catId)}
                  >
                    {copy.categoryLabels[catId]} ({categoryCounts[catId]})
                  </button>
                );
              })}
            </div>

            {/* Live results count + Expand/Collapse all control */}
            <div className="cs-faq-status-bar">
              <p className="cs-faq-status-text" aria-live="polite">
                {copy.showingCount(
                  filteredFaqs.length,
                  FAQ_ITEMS.length,
                  activeCategory === "all"
                    ? undefined
                    : copy.categoryLabels[activeCategory],
                )}
              </p>

              {filteredFaqs.length > 0 && (
                <button
                  type="button"
                  className="cs-faq-toggle-all"
                  aria-expanded={allFilteredOpen}
                  onClick={handleToggleAll}
                >
                  {allFilteredOpen ? copy.collapseAll : copy.expandAll}
                </button>
              )}
            </div>

            {filteredFaqs.length === 0 ? (
              <div className="cs-faq-empty">
                <h3 className="cs-faq-empty-title">
                  {copy.emptyTitle(searchQuery)}
                </h3>
                <p className="cs-faq-empty-desc">
                  {activeCategory === "all"
                    ? copy.emptyDescAll
                    : copy.emptyDescFiltered(copy.categoryLabels[activeCategory])}
                </p>
                <div className="cs-faq-empty-actions">
                  {activeCategory !== "all" && allCategoryMatches.length > 0 && (
                    <button
                      type="button"
                      className="cs-faq-empty-btn"
                      onClick={() => setActiveCategory("all")}
                    >
                      {copy.showAllMatchesBtn(allCategoryMatches.length)}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`cs-faq-empty-btn ${
                      activeCategory !== "all" && allCategoryMatches.length > 0
                        ? "cs-faq-empty-btn--outline"
                        : ""
                    }`}
                    onClick={resetFilters}
                  >
                    {copy.resetFiltersBtn}
                  </button>
                  <button
                    type="button"
                    className="cs-faq-empty-btn cs-faq-empty-btn--outline"
                    onClick={() => openSupportChat()}
                  >
                    {copy.askSupportBtn}
                  </button>
                </div>
              </div>
            ) : (
              <div className="cs-faq-list">
                {filteredFaqs.map((item) => {
                  const isOpen = openIds.has(item.id);
                  return (
                    <details
                      key={item.id}
                      id={item.id}
                      className="cs-faq-card"
                      open={isOpen}
                      onToggle={(e) =>
                        handleDetailsToggle(item.id, e.currentTarget.open)
                      }
                    >
                      <summary className="cs-faq-trigger">
                        <span>
                          <span className="cs-faq-num">
                            {item.num} · {copy.categoryLabels[item.category]} ·{" "}
                            {item.slaMetric[lang]}
                          </span>
                          <span className="cs-faq-q">{item.question[lang]}</span>
                        </span>
                        <span className="cs-faq-brace-toggle" aria-hidden="true">
                          {isOpen ? "{−}" : "{+}"}
                        </span>
                      </summary>

                      <div className="cs-faq-body">
                        <p className="cs-faq-a">{item.answer[lang]}</p>
                        <p className="cs-faq-highlight">{item.highlight[lang]}</p>
                        {item.action && (
                          <button
                            type="button"
                            className="cs-faq-inline-link"
                            onClick={() => onNavigate?.(item.action!.page)}
                          >
                            {item.action.label[lang]}
                          </button>
                        )}
                      </div>
                    </details>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ================================================================
          BAND 3 — VIBRANT STUDIO GREEN SLA ASSURANCE BAND (#5fa032)
          ================================================================ */}
      <section className="cs-testi-band">
        <div className="cs-band-inner">
          <div className="cs-testi-grid">
            <div className="cs-testi-left">
              <span className="cs-kicker" style={{ color: "#070a08" }}>
                {"{"} {copy.covenantsKicker} {"}"}
              </span>

              <div className="cs-testi-authors">
                {SLA_ASSURANCES.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`cs-testi-author-btn ${idx === activeSlaIdx ? "is-active" : ""}`}
                    onClick={() => setActiveSlaIdx(idx)}
                  >
                    <span>{item.name[lang]}</span>
                    <span className="cs-testi-metric-pill">{item.metric[lang]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="cs-testi-right">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeSla.id}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
                >
                  <p className="cs-testi-quote">“{activeSla.quote[lang]}”</p>
                  <div className="cs-testi-role">{activeSla.role[lang]}</div>
                  <button
                    type="button"
                    className="cs-testi-link"
                    onClick={() => onNavigate?.("case-studies")}
                  >
                    {copy.readDossiers}
                  </button>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================
          BAND 4 — DARK OBSIDIAN STUDIO OUTRO CTA (#070a08)
          ================================================================ */}
      <section className="cs-outro-band">
        <div className="cs-band-inner">
          <div className="cs-outro-grid">
            <div>
              <span className="cs-kicker" style={{ color: "#78c841" }}>
                {"{"} {copy.liveDeskKicker} {"}"}
              </span>
              <h2 className="cs-outro-title">{copy.outroTitle}</h2>
            </div>

            <div className="cs-outro-brace-stage">
              <span className="cs-outro-giant-brace" aria-hidden="true">
                {"{"}
              </span>
              <div
                style={{
                  display: "flex",
                  gap: 12,
                  flexWrap: "wrap",
                  justifyContent: "center",
                }}
              >
                <button
                  type="button"
                  className="cs-outro-pill-btn"
                  onClick={() => openSupportChat()}
                >
                  {copy.askSupport}
                </button>
                <button
                  type="button"
                  className="cs-outro-pill-btn"
                  style={{
                    background: "transparent",
                    color: "#f4f7f4",
                    border: "1px solid rgba(255,255,255,0.28)",
                  }}
                  onClick={() => onStart?.("register")}
                >
                  {copy.startContract}
                </button>
              </div>
              <span className="cs-outro-giant-brace" aria-hidden="true">
                {"}"}
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export default FAQPage;
