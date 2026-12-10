# Native Review Sheet — User-Facing Afaan Oromoo (`om`) Strings Matching English

Generated on 2026-12-01 from `node scripts/check-untranslated-i18n.mjs` across all 41 multi-locale dictionary objects under `apps/frontend/src/`.

**Exclusions applied per review brief:**
- **Product names**: `Yekis`, `Telebirr`, `CBE Birr`, `Safaricom M-Pesa`, `M-Pesa`, `Chapa`, `Fayda` (plus `Google`, `Telegram` auth provider names)
- **Numbers / numeric ranges / amounts**: e.g. `-68%`, `3x`, `180+`, `3.4x`, `42K+`, `100%`, `1500`, `15,000 ETB`, `85,000 ETB`, `45,000 – 120,000 ETB`, `ETB 10,000 – 30,000`
- **URLs / emails / sample filenames / internal IDs**: `https://...`, `app.yekis.com / escrow / YK-2481`, `you@example.com`, `{start-project@yekis.et}`, `addis-cafe-menu.fig · launch-poster.pdf · amharic-copy.docx`, category/tab/study IDs

---

## 1. User-Facing Copy Needing Oromo Translation / Confirmation

| Source File | Dictionary & Key | Current `om` (= `en`) Text | Native Review Status |
|---|---|---|---|
| `apps/frontend/src/AboutPage.tsx` | `ABOUT_COPY.kpiEscrowSuffix` | `M+ ETB` | Pending native review |
| `apps/frontend/src/AboutPage.tsx` | `ABOUT_COPY.topics[0].value` | `Enterprise Escrow Onboarding` | Pending native review |
| `apps/frontend/src/AboutPage.tsx` | `ABOUT_COPY.topics[1].value` | `ERCA VAT & Withholding Integration` | Pending native review |
| `apps/frontend/src/AboutPage.tsx` | `ABOUT_COPY.topics[2].value` | `Fayda KYC & Agency Verification` | Pending native review |
| `apps/frontend/src/browserWalletCopy.ts` | `BROWSER_WALLET_COPY.selectedLabels.M_PESA` | `M-Pesa (0716 356 515 - Till 882199)` | Pending native review (`Till` vs localized) |
| `apps/frontend/src/browserWalletCopy.ts` | `BROWSER_WALLET_COPY.companyName` | `Yekis Technologies PLC` | Pending native review |
| `apps/frontend/src/browserWalletCopy.ts` | `BROWSER_WALLET_COPY.idPrefix` | `ID:` | Pending native review |
| `apps/frontend/src/caseStudiesData.ts` | `CASE_STUDIES_COPY.kpiVolumeSuffix` | `K ETB` | Pending native review |
| `apps/frontend/src/chatWorkspaceCopy.ts` | `CHAT_WORKSPACE_COPY.yekisBotLabel` | `YekisBot` | Pending native review |
| `apps/frontend/src/components/dashboard/dashboardCopy.ts` | `DASHBOARD_COPY.table.thEscrowEtb` | `Escrow (ETB)` | Pending native review |
| `apps/frontend/src/components/ProfileBanner.tsx` | `BANNER_PRESET_TEXT.emerald-canopy.label` | `Emerald Canopy` | Pending native review |
| `apps/frontend/src/components/ProfileBanner.tsx` | `BANNER_PRESET_TEXT.abyssal-slate.label` | `Abyssal Slate` | Pending native review |
| `apps/frontend/src/components/ProfileBanner.tsx` | `BANNER_PRESET_TEXT.highland-indigo.label` | `Highland Indigo` | Pending native review |
| `apps/frontend/src/components/ProfileBanner.tsx` | `BANNER_PRESET_TEXT.obsidian-grid.label` | `Obsidian Grid` | Pending native review |
| `apps/frontend/src/FAQPage.tsx` | `FAQ_COPY.categoryLabels.verification` | `FAYDA ID` | Pending native review |
| `apps/frontend/src/FeesPage.tsx` | `FEES_COPY.rowVat` | `ERCA VAT` | Pending native review |
| `apps/frontend/src/gigSellerDashboardCopy.ts` | `GIG_SELLER_DASHBOARD_COPY.tagsPlaceholder` | `logo, branding, illustrator` | Pending native review |
| `apps/frontend/src/workflowWorkspaceCopy.ts` | `WORKFLOW_WORKSPACE_COPY.jobs.minEtbPlaceholder` | `Min ETB` | Pending native review |
| `apps/frontend/src/workflowWorkspaceCopy.ts` | `WORKFLOW_WORKSPACE_COPY.jobs.maxEtbPlaceholder` | `Max ETB` | Pending native review |

---

## 2. User-Facing Currency Codes, Acronyms, Company/Reviewer Names & Selector Labels

Confirm whether these Latin-script labels should remain unchanged in Oromo or be adapted:

| Source File | Dictionary & Key | Current `om` (= `en`) Text | Notes |
|---|---|---|---|
| `apps/frontend/src/browserWalletCopy.ts` | `BROWSER_WALLET_COPY.amountPlaceholder` | `ETB` | Currency code |
| `apps/frontend/src/FeesPage.tsx` | `FEES_COPY.etbTag` | `ETB` | Currency code |
| `apps/frontend/src/FeesPage.tsx` | `FEES_COPY.currencyCode` | `ETB` | Currency code |
| `apps/frontend/src/FeesPage.tsx` | `FEES_COPY.slaTag` | `SLA` | Technical acronym |
| `apps/frontend/src/FeesPage.tsx` | `FEES_COPY.rails[2].name` | `M-Pesa ET` | Product + country suffix |
| `apps/frontend/src/PaymentReturn.tsx` | `COPY.currency` | `ETB` | Currency code |
| `apps/frontend/src/ProfilePage.tsx` | `PROFILE_PAGE_COPY.portfolioPlaceholderFallback` | `P` | Single-letter placeholder |
| `apps/frontend/src/settingsWorkspaceCopy.ts` | `SETTINGS_WORKSPACE_COPY.deactivateDialog.confirmPhrasePlaceholder` | `DEACTIVATE` | Matches exact literal input required by dialog |
| `apps/frontend/src/i18n.ts` | `translations.marketing.trustRail.multiLanguage` | `English · አማርኛ · Oromiffa · ትግርኛ` | Language switcher display |
| `apps/frontend/src/i18n.ts` | `translations.marketing.footer.langToggle` | `EN / አማ / ORO / ትግ` | Language switcher toggle |
| `apps/frontend/src/caseStudiesData.ts` | `STUDIES_BY_LANG.[0].client` / `clientShort` / `quoteAuthor` | `Abyssinia Freight & Cold-Chain PLC` / `Abyssinia Freight` / `Yared K.` | Sample entity & author |
| `apps/frontend/src/caseStudiesData.ts` | `STUDIES_BY_LANG.[1].clientShort` / `quoteAuthor` | `Kaffa Exporters` / `Meron G.` | Sample entity & author |
| `apps/frontend/src/caseStudiesData.ts` | `STUDIES_BY_LANG.[2].clientShort` / `quoteAuthor` | `Biruh Health NGO` / `Dr. Sara M.` | Sample entity & author |
| `apps/frontend/src/caseStudiesData.ts` | `STUDIES_BY_LANG.[3].client` / `clientShort` / `quoteAuthor` | `Sheger Retail Group` / `Sheger Retail` / `Hanna G.` | Sample entity & author |
| `apps/frontend/src/caseStudiesData.ts` | `STUDIES_BY_LANG.[4].clientShort` / `quoteAuthor` | `Highlands Co-op` / `Betty A.` | Sample entity & author |
| `apps/frontend/src/caseStudiesData.ts` | `STUDIES_BY_LANG.[5].client` / `clientShort` / `quoteAuthor` | `East Rift Manufacturing PLC` / `East Rift Mfg` / `Nardos A.` | Sample entity & author |
| `apps/frontend/src/landingV2Copy.ts` | `REVIEWS_TEXT_BY_LANG.[0..11].name` | `Abel T.`, `Meron G.`, `Dawit B.`, `Hanna L.`, `Samuel K.`, `Lidia F.`, `Yonas M.`, `Betty A.`, `Kalid H.`, `Hanna G.`, `Sara M.`, `Nardos A.` | Reviewer names (Latin script) |
