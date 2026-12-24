import { type Language } from "../../i18n";

/**
 * The copy for the platform-wide YekisBot assistant.
 *
 * The panel is one of the few surfaces a member meets before they have an
 * account, so it is written in the four platform languages from the start.
 * The questions are the ones a member actually asks, in the words a member
 * would use — not the titles of the policy articles.
 */

export type YekisBotCopy = {
  launcherLabel: string;
  panelTitle: string;
  panelSubtitle: string;
  heroTitle: string;
  inputLabel: string;
  inputPlaceholder: string;
  sendBtn: string;
  closeBtn: string;
  newChat: string;
  ticketReviewTitle: string;
  ticketSubjectLabel: string;
  ticketDetailsLabel: string;
  ticketCategoryLabel: string;
  ticketConfirmBtn: string;
  ticketCancelBtn: string;
  ticketCreatedMessage: string;
  ticketPreparedHint: string;
  thinking: string;
  groundedIn: string;
  nextSteps: string;
  didThisHelp: string;
  helpfulBtn: string;
  notHelpfulBtn: string;
  feedbackThanks: string;
  errorMessage: string;
  disclaimer: string;
  knowledgeMode: string;
  aiMode: string;
  recordsMode: string;
  unverifiedClaims: string;
  confidenceHigh: string;
  confidenceMedium: string;
  confidenceLow: string;
  openActions: Record<string, string>;
  relatedQuestions: string;
  suggestions: Record<string, string[]>;
  /**
   * The title of each policy article, in this language, keyed by the article
   * id the API returns in a citation. The corpus itself stays in English — it
   * is what the model is shown — so a citation would otherwise be the one
   * English line inside an Amharic answer. An id that is missing here falls
   * back to the title the API sent.
   */
  sourceTitles?: Record<string, string>;
};

export const YEKIS_BOT_ASSISTANT_COPY: Record<Language, YekisBotCopy> = {
  en: {
    relatedQuestions: "Related questions",
    launcherLabel: "Ask YekisBot",
    panelTitle: "YekisBot",
    panelSubtitle: "Answers from Yekis's own policy articles",
    heroTitle: "How can we help?",
    inputLabel: "Ask about Yekis",
    inputPlaceholder: "e.g. how do I withdraw my money?",
    sendBtn: "Send",
    closeBtn: "Close",
    newChat: "New chat",
    ticketReviewTitle: "Review before creating",
    ticketSubjectLabel: "Subject",
    ticketDetailsLabel: "Details",
    ticketCategoryLabel: "Category",
    ticketConfirmBtn: "Confirm and create ticket",
    ticketCancelBtn: "Cancel",
    ticketCreatedMessage: "Support ticket created. The Support Desk will follow up in your Support thread.",
    ticketPreparedHint: "Nothing is sent until you confirm.",
    thinking: "YekisBot is reading Yekis's policy…",
    groundedIn: "Grounded in",
    nextSteps: "Next steps",
    didThisHelp: "Did this help?",
    helpfulBtn: "Yes, thanks",
    notHelpfulBtn: "Not really",
    feedbackThanks: "Thank you — that helps us make YekisBot better.",
    errorMessage: "YekisBot could not answer just now. Please try again.",
    disclaimer:
      "YekisBot explains and drafts. It cannot move money, approve verification or rule on a dispute.",
    knowledgeMode: "Answered from Yekis's policy articles.",
    aiMode: "Answered by YekisBot, grounded in Yekis's policy articles.",
    recordsMode: "Answered from your Yekis records.",
    unverifiedClaims:
      "Some details are not in the policy articles — a human at support can confirm them.",
    confidenceHigh: "High confidence",
    confidenceMedium: "Medium confidence",
    confidenceLow: "Low confidence",
    openActions: {
      OPEN_ESCROW: "Open Escrow",
      OPEN_WALLET: "Open Wallet",
      OPEN_VERIFICATION: "Open Verification",
      OPEN_DISPUTES: "Open Disputes",
      OPEN_CONTRACTS: "Open Contracts",
      OPEN_GIGS: "Open Gigs",
      OPEN_JOBS: "Open Jobs",
      OPEN_PROFILE: "Open Profile",
      OPEN_SUPPORT: "Open Support",
      OPEN_SETTINGS: "Open Settings",
      OPEN_NOTIFICATIONS: "Open Notifications",
    },
    suggestions: {
      client: [
        "How do I get my money out?",
        "What are the fees?",
        "My payment has not arrived",
        "How do I post a job?",
      ],
      freelancer: [
        "When will I be paid?",
        "How do I withdraw my balance?",
        "How do I publish a gig?",
        "How do verification and payouts work?",
      ],
      staff: [
        "How long do I have to answer a ticket?",
        "What is the dispute process?",
        "How does automatic release work?",
        "What are the KYC tiers?",
      ],
      guest: [
        "What is escrow?",
        "How does Yekis protect a payment?",
        "What does it cost?",
        "How do I get started?",
      ],
    },
  },
  am: {
    relatedQuestions: "ተያያዩ ጥያቄዎች",
    launcherLabel: "YekisBotን ጠይቅ",
    panelTitle: "YekisBot",
    panelSubtitle: "ከYekis የመድበት ፖሊሲ ጽሑፎች የተመለከተ መልስ",
    heroTitle: "እንዴት እንርዳዎት?",
    inputLabel: "ስለ Yekis ጠይቅ",
    inputPlaceholder: "ለምሳሌ ገንዘቤን እንዴት አውጣለሁ?",
    sendBtn: "ላክ",
    closeBtn: "ዝጋ",
    newChat: "አዲስ ውይይት",
    ticketReviewTitle: "ከመፍጠር በፊት ይመልከቱ",
    ticketSubjectLabel: "ርዕስ",
    ticketDetailsLabel: "ዝርዝር",
    ticketCategoryLabel: "ምድብ",
    ticketConfirmBtn: "አረጋግጥና ቲኬት ፍጠር",
    ticketCancelBtn: "ሰርዝ",
    ticketCreatedMessage: "የድጋፍ ቲኬት ተፈጥሯል። የድጋፍ ቡድኑ በድጋፍ ውይይትዎ ምላሽ ይሰጣል።",
    ticketPreparedHint: "እስኪያረጋግጡ ድረስ ምንም አይላክም።",
    thinking: "YekisBot Yekis ካብራዮ እየተከታተለ ነው…",
    groundedIn: "የተመለከተበት",
    nextSteps: "ቀጣይ እርምጃዎች",
    didThisHelp: "አስራል?",
    helpfulBtn: "አዎ፣ አመሰግናለሁ",
    notHelpfulBtn: "በጣም አይደለም",
    feedbackThanks: "አመሰግናለሁ — YekisBotን ለማሻሻል ይረዳል።",
    errorMessage: "YekisBot አሁን መልስ ስልጣ አልተቻለም። እንደግን ይሞክሩ።",
    disclaimer:
      "YekisBot ያስረዳልና ጽሑፍ ይጠቅማል። ገንዘብ ማዛዣት፣ ማረጋግጥ መቀበል ወይም ግጭት መፍታት አይችልም።",
    knowledgeMode: "ከYekis የመድበት ፖሊሲ ጽሑፎች ተመልሷል።",
    aiMode: "በYekisBot ተመልሷል — ከYekis የመድበት ፖሊሲ ጽሑፎች ጋር።",
    recordsMode: "ከእርስዎ የYekis መዝገቦች ተመልሷል።",
    unverifiedClaims:
      "ከፖሊሲ ጽሑፎች ውጭ ያሉ ዝርዝሮች አሉ — ድጋፍ ቢሆን በሰው ሰራሽ ይረጋገጣል።",
    confidenceHigh: "ከፍተኛ እርግጠኝነት",
    confidenceMedium: "መካከለኛ እርግጠኝነት",
    confidenceLow: "ዝቅተኛ እርግጠኝነት",
    openActions: {
      OPEN_ESCROW: "እስክሮ ክፈት",
      OPEN_WALLET: "ቦርሳ ቦታ ክፈት",
      OPEN_VERIFICATION: "ማረጋግጥ ክፈት",
      OPEN_DISPUTES: "ግጭቶች ክፈት",
      OPEN_CONTRACTS: "ውሎች ክፈት",
      OPEN_GIGS: "ግሎች ክፈት",
      OPEN_JOBS: "ሥራዎች ክፈት",
      OPEN_PROFILE: "መገለጫ ክፈት",
      OPEN_SUPPORT: "ድጋፍ ክፈት",
      OPEN_SETTINGS: "ቅንብሮች ክፈት",
      OPEN_NOTIFICATIONS: "ማሳወቂያዎች ክፈት",
    },
    suggestions: {
      client: [
        "ገንዘቤን እንዴት አውጣለሁ?",
        "ክፍያዎቹ ስንት ናቸው?",
        "ክፍያዬ አልደረሰም",
        "ሥራ እንዴት ካስገባለሁ?",
      ],
      freelancer: [
        "መቼ ክፍያ እንውጣለሁ?",
        "ቀሪ ሒሳቤን እንዴት አውጣለሁ?",
        "ግል እንዴት አሳትማለሁ?",
        "ማረጋግጥና ክፍያ እንዴት ይሠራሉ?",
      ],
      staff: [
        "ትክክል መልስ ለመስጠት ስንት አለም?",
        "የግጭት ሂደት እንዴት ነው?",
        "ራስ-ማስተቀምጥ እንዴት ይሠራል?",
        "የKYC ደረጃዎች ምንት ናቸው?",
      ],
      guest: [
        "እስክሮ ምንት ነው?",
        "Yekis ክፍያን እንዴት ይጠብቃል?",
        "ወጪ ስንት ያስወሳል?",
        "እንዴት ማጀመር ነው?",
      ],
    },
    sourceTitles: {
      "escrow-flow": "የኤስክሮ ደረጃዎች እንዴት ይሠራሉ",
      "auto-release": "ሰባት ቀን በኋላ ራስፊ መለቅ",
      "fees": "የመድበት እና የክፍያ መጠበቂያዎች",
      "kyc-tiers": "የKYC መስክሮችና ሥራን የሚከፈቱት",
      "withdrawal": "ከቦርሳ ገንዘብ መውጣት",
      "top-up": "የቦርሳ ማስገቢያና ደረሰኝ",
      "disputes": "ግጭት መገረብና ማስተናከል",
      "gig-publishing": "ጌግ መለጠፍ",
      "reviews": "ግምገማዎች እንዴት ይታያሉ",
      "messaging": "መልዕክት፣ አቅራቢዎችና መዙርረት መከለከል",
      "support-sla": "የድጋፍ ምላሽ ጊዜዎች",
      "telegram": "ቴሌግራም ማጣሪያ",
      "limits": "YekisBot ምን ሊደረግ አይችልም",
      "jobs-proposals": "ስራ መለጠፍና እጅግ ምርጫ",
      "contracts-milestones": "ውሎችና ደረጃዎች",
      "gig-orders": "ጌግ ማዘዝና ሥራውን ማግኘት",
      "wallet-balance": "የቦርሳ ቀሪ ሂሳብ ከየት ይገኛል",
      "notifications": "እንዳነገርዎት ይታወቃሉ",
      "account-security": "የይለፍ ቃል፣ ክፍለ ጊዜና ተጨማሪ ማረጋገጫ",
      "safety-fraud": "ደህንነትን መጠበቅና ችግር መጠበቅ",
      "data-privacy": "መረጃዎና ፈቃድዎ",
      "languages": "የYekis አገልግሎት ቋንቋዎች",
      "getting-started": "በYekis ላይ የመጀመሪያ ሥራ ማግኘት",
      "assistant-yekis-bot": "YekisBotን እንዴት ማጠቀም",
    },
  },
  om: {
    relatedQuestions: "Gaaffilee walitti qabu",
    launcherLabel: "YekisBot gaafadhu",
    panelTitle: "YekisBot",
    panelSubtitle: "Yekis manaa dhimmichaa barreeffamaa irraa deeraa",
    heroTitle: "Akkamittan isin gargaaruu dandeenya?",
    inputLabel: "Yekis ilallana gaafadhu",
    inputPlaceholder: "f.e. baajata koo akkooseen?",
    sendBtn: "Ergeessi",
    closeBtn: "Cufi",
    newChat: "Marii haaraa",
    ticketReviewTitle: "Dursa uumuu dura ilaali",
    ticketSubjectLabel: "Mata duree",
    ticketDetailsLabel: "Bal'ina",
    ticketCategoryLabel: "Ramaddii",
    ticketConfirmBtn: "Mirkaneessii tikkeetii uumi",
    ticketCancelBtn: "Haqi",
    ticketCreatedMessage: "Tikeetiin deeggarsaa uumameera. Deeggarsi haasaa keessan keessatti deebii kenna.",
    ticketPreparedHint: "Yeroo mirkaneessitan malee hommaan hin ergamu.",
    thinking: "YekisBot seeraan Yekisa barbaa jira…",
    groundedIn: "Kan hundaa'u",
    nextSteps: "Tarreeffama itti aanu",
    didThisHelp: "Tureessu dandeessuu?",
    helpfulBtn: "Eeyyee, galatame",
    notHelpfulBtn: "Lakki",
    feedbackThanks: "Galatame — YekisBot fooyya'aachuuf gargaa.",
    errorMessage: "YekisBot ammaa deebii hin deebifne. Irra deebi'i.",
    disclaimer:
      "YekisBot ibsaa, barreeffama qophaa. Kaffaltii sochuu, mirgaa galmeessuu yookaan adal qofaa hin danda'u.",
    knowledgeMode: "Yekis manaa dhimmichaa barreeffamaa irraa deeraa.",
    aiMode: "YekisBot deebii deeraa — Yekis seeraa barreeffamaa waliin.",
    recordsMode: "Ragaa Yekis keessan irraa deebi'eera.",
    unverifiedClaims:
      "Barreeffamaan keessaa hin jirratan qabiyyee tokko jira — gargaa dhuguu namaa qofaaf.",
    confidenceHigh: "AamAnte dhaabbata",
    confidenceMedium: "Aamante walda'aa",
    confidenceLow: "Aamante low",
    openActions: {
      OPEN_ESCROW: "Escrow bani",
      OPEN_WALLET: "Wallet bani",
      OPEN_VERIFICATION: "Miree bani",
      OPEN_DISPUTES: "Adal bani",
      OPEN_CONTRACTS: "Hayyama bani",
      OPEN_GIGS: "Gig bani",
      OPEN_JOBS: "Hojii bani",
      OPEN_PROFILE: "Qabeenyuu bani",
      OPEN_SUPPORT: "Gargaarsa bani",
      OPEN_SETTINGS: "Qindaa'ina bani",
      OPEN_NOTIFICATIONS: "Beekisa bani",
    },
    suggestions: {
      client: [
        "Baajata koo akkooseen?",
        "Kireessan hundaa?",
        "Kaffaltii koo hin dargii.",
        "Hojii akkoo seen?",
      ],
      freelancer: [
        "Yooñe kaffaltii argadha?",
        "Balance koo akkooseen?",
        "Gig akkoo seen?",
        "Mireenii, kaffaltii akkoo hojjetu?",
      ],
      staff: [
        "Deebii kennuuf yooñe turetti?",
        "Adal akkoo raawwatama?",
        "Oolchuun miila akkoo hojjetu?",
        "KYC barnaa meeshaa?",
      ],
      guest: [
        "Escrow waa?",
        "Yekis kaffaltii akkoo eegu?",
        "Qabiyyeen meeshaa?",
        "Hojjii akkoo eegalu?",
      ],
    },
    sourceTitles: {
      "escrow-flow": "Waa'eeffata milestoona escrow akkitti",
      "auto-release": "Kaffaltii ofiitti kennuu booraa daldala kana booda",
      "fees": "Platformii fi kaffaltii dhimmii",
      "kyc-tiers": "Qabiyyee KYC tii fi hojii dhaqqii hojjetu",
      "withdrawal": "Baanki itti baasachu",
      "top-up": "Baankii kennuuu fi ragaa",
      "disputes": "Adal dhaqqeessuu fi xumuramsuu",
      "gig-publishing": "Gig erga",
      "reviews": "Qabiyyeeffamaa akkami qaqqabi",
      "messaging": "Habbii, idaa man'saa'ee fi abaararraa itti fufu",
      "support-sla": "Gargaarsa deebiif yeroo murtii",
      "telegram": "Telegram irratti xuqqa",
      "limits": "YekisBot maal hojii hin danda'u",
      "jobs-proposals": "Hojii erga fi murtii filanna",
      "contracts-milestones": "Hayyamaa fi milestoona",
      "gig-orders": "Gig injAAFACHuu fi hojii argachu",
      "wallet-balance": "Baankii koo balansii hundaa dhufu",
      "notifications": "Akkaata erga",
      "account-security": "Eenyummeessaa, seenkessaa fi qabiyyee kaffaltii dabaluu",
      "safety-fraud": "Nagaa qabeessuu fi probleem gabaasa",
      "data-privacy": "Ragaa yoo'aa fi hayyamaa",
      "languages": "Afaanii Yekis",
      "getting-started": "Hojii dhuguu dhuguu Yekis irratti",
      "assistant-yekis-bot": "YekisBot itti fayyadama",
    },
  },
  ti: {
    relatedQuestions: "ተያያይ ጥያቄዎች",
    launcherLabel: "YekisBot ጠይቅ",
    panelTitle: "YekisBot",
    panelSubtitle: "ከYekis የመድበት ፖሊሲ ጽሑፎች የተመለከተ መልስ",
    heroTitle: "ከመይ ክንሕግዘኩም ንኽእል?",
    inputLabel: "ስለ Yekis ጠይቅ",
    inputPlaceholder: "ለምሳሌ ካሽክ በእንገት?",
    sendBtn: "ላክ",
    closeBtn: "ዝጋ",
    newChat: "ሓድሽ ውይይት",
    ticketReviewTitle: "ከመፍጠር በፊት ይመልከቱ",
    ticketSubjectLabel: "ርዕስ",
    ticketDetailsLabel: "ዝርዝር",
    ticketCategoryLabel: "ምድብ",
    ticketConfirmBtn: "አረጋግጥና ቲኬት ፍጠር",
    ticketCancelBtn: "ሰርዝ",
    ticketCreatedMessage: "የድጋፍ ቲኬት ተፈጥሯል። የድጋፍ ቡድኑ በድጋፍ ውይይትዎ ምላሽ ይሰጣል።",
    ticketPreparedHint: "እስኪያረጋግጡ ድረስ ምንም አይላክም።",
    thinking: "YekisBot Yekis ፖሊሲ እየመነበረ ነው…",
    groundedIn: "የተመለከተበት",
    nextSteps: "ቀጣይ እርምጃዎች",
    didThisHelp: "ተጠቅማል?",
    helpfulBtn: "አዎ፣ አመሰግናለሁ",
    notHelpfulBtn: "በጣም አይደለም",
    feedbackThanks: "አመሰግናለሁ — YekisBotን ለማሻሻል ይረዳል።",
    errorMessage: "YekisBot አሁን መልስ ስልጣ አልተቻለም። እንደግን ይሞክሩ።",
    disclaimer:
      "YekisBot ያስረዳልና ጽሑፍ ይጠቅማል። ካሽ ማዛዣት፣ ማረጋግጥ መቀበል ወይም ግጭት መፍታት አይችልም።",
    knowledgeMode: "ከYekis የመድበት ፖሊሲ ጽሑፎች ተመልሷል።",
    aiMode: "በYekisBot ተመልሷል — ከYekis የመድበት ፖሊሲ ጽሑፎች ጋር።",
    recordsMode: "ካብ ናይ የኪስ መዝገብካ ተመሊሱ።",
    unverifiedClaims:
      "ከፖሊሲ ጽሑፎች ውጭ ያሉ ዝርዝሮች አሉ — ድጋፍ ቢሆን በሰው ሰራሽ ይረጋገጣል።",
    confidenceHigh: "ከፍተኛ እርግጠኝነት",
    confidenceMedium: "መካከለኛ እርግጠኝነት",
    confidenceLow: "ዝቅተኛ እርግጠኝነት",
    openActions: {
      OPEN_ESCROW: "እስክሮ ክፈት",
      OPEN_WALLET: "ቦርሳ ቦታ ክፈት",
      OPEN_VERIFICATION: "ማረጋግጥ ክፈት",
      OPEN_DISPUTES: "ግጭቶች ክፈት",
      OPEN_CONTRACTS: "ውሎች ክፈት",
      OPEN_GIGS: "ግሎች ክፈት",
      OPEN_JOBS: "ሥራዎች ክፈት",
      OPEN_PROFILE: "መገለጫ ክፈት",
      OPEN_SUPPORT: "ድጋፍ ክፈት",
      OPEN_SETTINGS: "ቅንብሮች ክፈት",
      OPEN_NOTIFICATIONS: "ማሳወቂያዎች ክፈት",
    },
    suggestions: {
      client: [
        "ካሽክ በእንገት?",
        "ክፍያቶች ኤንትነው?",
        "ክፍያዬ አልደረሰም",
        "ሥራ እንዴት እንለግድ?",
      ],
      freelancer: [
        "መቼ ክፍያ እንውጣት?",
        "ቀሪ ሒሳብ እንዴት እንውጣት?",
        "ግል እንዴት እንከፍት?",
        "ማረጋግጥና ክፍያ እንዴት ይሠራሉ?",
      ],
      staff: [
        "ድምጽ ለመስጠት ስንት አለም?",
        "ግጭት ሂደት እንዴት ነው?",
        "ራስ-ማስተቀምጥ እንዴት ይሠራል?",
        "የKYC ደረጃዎች ምንት ናቸው?",
      ],
      guest: [
        "እስክሮ ምንት ነው?",
        "Yekis ክፍያን እንዴት ይጠብቃል?",
        "ወጪ ስንት ያስወሳል?",
        "እንዴት ማጀመር ነው?",
      ],
    },
    sourceTitles: {
      "escrow-flow": "እስክሮ ደረጃዎች እንዴት ይሠራሉ",
      "auto-release": "ሰባት ቀን በኋላ ራስፊ መለቅ",
      "fees": "የመድበት እና የክፍያ መጠበቂያዎች",
      "kyc-tiers": "የKYC መስክሮችና ሥራን የሚከፈቱት",
      "withdrawal": "ከቦርሳ ገንዘብ መውጣት",
      "top-up": "የቦርሳ ማስገቢያና ደረሰኝ",
      "disputes": "ግጭት መገረብና ማስተናከል",
      "gig-publishing": "ጌግ መለጠፍ",
      "reviews": "ግምገማዎች እንዴት ይታያሉ",
      "messaging": "መልዕክት፣ አቅራቢዎችና መዙርረት መከለከል",
      "support-sla": "የድጋፍ ምላሽ ጊዜዎች",
      "telegram": "ቴሌግራም ማጣሪያ",
      "limits": "YekisBot ምን ሊደረግ አይችልም",
      "jobs-proposals": "ስራ መለጠፍና እጅግ ምርጫ",
      "contracts-milestones": "ውሎችና ደረጃዎች",
      "gig-orders": "ጌግ ማዘዝና ሥራውን ማግኘት",
      "wallet-balance": "የቦርሳ ቀሪ ሂሳብ ከየት ይገኛል",
      "notifications": "እንዳነገርዎት ይታወቃሉ",
      "account-security": "የይለፍ ቃል፣ ክፍለ ጊዜና ተጨማሪ ማረጋገጫ",
      "safety-fraud": "ደህንነትን መጠበቅና ችግር መጠበቅ",
      "data-privacy": "መረጃዎና ፈቃድዎ",
      "languages": "የYekis አገልግሎት ቋንቋዎች",
      "getting-started": "በYekis ለይ የመጀመሪያ ሥራ ማግኘት",
      "assistant-yekis-bot": "YekisBotን እንዴት ማጠቀም",
    },
  },
};
