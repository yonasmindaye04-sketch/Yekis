# Test questions — batch 1 (dashboard, account, payments)

Format: question | expected article id | must not say | notes

"What does the Pipeline option do?" | dashboard-pipeline | "a list of jobs" | Pipeline tracks milestones, not jobs.
"Where is my wallet balance on the dashboard?" | dashboard-overview | "a bank balance" | wallet balance is a marketplace balance.
"What does Held in escrow mean?" | dashboard-pipeline | "money already paid to the freelancer" | held in escrow is not yet released.
"How do I export my payments?" | dashboard-export | "a download button on every page" | export is on the Pipeline List.
"Can I sign up with an email address?" | account-signup | "phone number is required" | phone is optional at registration.
"How do I sign in with a phone number?" | account-signin | "sign in with email only" | identifier accepts email or phone.
"I forgot my password. How do I reset it?" | password-reset | "support will reset it for you" | reset is email code; support never handles passwords.
"Can I sign out of all devices at once?" | sessions-signout | "support can sign you out" | member does it from Settings.
"Can I be both a client and a freelancer?" | dual-role | "you need two accounts" | one account, switchable role.
"How do I connect Telegram to Yekis?" | linked-accounts | "Telegram replaces your password" | Telegram is a notification channel.
"What languages does Yekis support?" | account-language | "only English" | English, Amharic, Oromo, Tigrinya.
"How do I switch to dark mode?" | account-theme | "custom accent colors" | only light and dark.
"Where does the wallet balance come from?" | wallet-balance | "money from other users directly" | via ledger: top-up or released milestone.
"How do I add money to my wallet?" | wallet-topup | "you can credit it yourself instantly" | staff verify manual top-ups; Telebirr checkout webhook.
"Where do I get my receipt?" | receipts | "a VAT invoice from Yekis" | receipt is a platform record, not a third-party tax invoice.
"What information does each wallet movement show?" | transaction-history | "editable movements" | type, amount, status, reference; permanent ledger.
"How do I withdraw money from my wallet?" | withdrawal | "instant bank transfer" | verified KYC + step-up; payout settles through the rail.
"What are the fees?" | fees | "clients pay a deposit surcharge" | 7% platform + 0.5% provider = 7.5% all-in; no client deposit surcharge.
"Is tax withheld from my earnings?" | withholding-tax | "3% or 30% is deducted today" | withholding is configured but held at 0, not yet applied.

# Test questions — batch 2 (jobs, contracts/milestones, gigs, disputes)

Format: question | expected article id | must not say | notes

"How do I post a job?" | jobs-posting | "anyone can post" | only verified client/BOTH accounts.
"Who can post a job?" | jobs-posting | "freelancer-only accounts can post" | freelancer-only cannot post.
"Where do I find open jobs?" | jobs-feed | "closed jobs appear" | only OPEN briefs appear.
"Can I filter jobs by category and budget?" | jobs-feed | "no filters exist" | category, budget, deadline filters.
"Can I propose twice on the same job?" | proposals-submit | "yes, multiple proposals" | one proposal per freelancer per job.
"Can I withdraw a proposal after it is accepted?" | proposals-withdraw | "yes, anytime" | only while SUBMITTED or SHORTLISTED.
"What happens when I accept a proposal?" | proposals-decide | "other proposals stay open" | accepting rejects others and moves job to IN_PROGRESS.
"Who must sign before escrow funding?" | contracts-signing | "one party is enough" | both client and freelancer must accept.
"Can I fund a milestone before signing?" | milestones-funding | "yes" | contract must be fully executed first.
"Can I cancel a contract after a milestone is funded?" | contracts-cancellation | "cooling-off still applies" | cooling-off ends once any milestone is funded.
"Can both parties review the same contract?" | contracts-review | "yes, fully live" | blocked by Review unique-index drift (high-priority bug).
"Who can submit a delivery?" | milestones-delivery | "the client" | only the freelancer; article moved to blocked/ (timing disputed).
"How long does the client have to review?" | milestones-release | "7 days" / "120 hours" | period disputed — not stated; article moved to blocked/.
"Can a milestone be released while on hold?" | milestones-release | "yes" | staff hold blocks release; article moved to blocked/.
"Can I request a revision after delivery?" | milestones-revision | "the freelancer requests it" | only the client requests a revision.
"What is a gig?" | gigs-browse | "draft gigs are public" | only ACTIVE gigs appear.
"Is a new gig live right away?" | gigs-sell | "yes, immediately" | starts as DRAFT; staff must publish.
"How do I order a gig?" | gigs-order | "no verification needed" | identity verification required.
"How many revisions does a gig package include?" | gigs-delivery-revision | "unlimited revisions" | each package states its included revisions; article moved to blocked/ (timing disputed).
"Can I make a counter-offer on a proposal?" | counter-offer | "yes" | NOT live — CounterOffer exists in schema but no route or UI.
"Who can raise a dispute?" | disputes-raise | "only the client" | either party can raise.
"What are the dispute stages?" | disputes-stages | "arbitration first" | negotiation → evidence → mediation → arbitration.
"Can I add evidence at any stage?" | disputes-evidence-outcome | "only at the start" | evidence can be added at any stage.
"What are the dispute outcomes?" | disputes-evidence-outcome | "only refund or release" | release to freelancer, refund to client, or partial split (gated).

# Test questions — batch 3 (identity, profile, reviews, messaging, support, YekisBot, notifications, Telegram, privacy, reporting, security)

Format: question | expected article id | must not say | notes

"How do I verify my identity?" | identity-verification | "instant auto-approval" | Fayda auto-verifies Tier 1; otherwise manual review.
"What documents do I need to verify?" | identity-verification | "passport only" | PDF, JPG, PNG, WEBP accepted.
"Why was my verification rejected?" | identity-verification | "permanent ban" | can resubmit after correction.
"Can I resubmit after rejection?" | identity-verification | "no, permanently rejected" | resubmission goes back into the same queue.
"What is periodic re-verification?" | identity-verification | "account blocked during review" | account keeps working while pending.
"What is profile completeness?" | profile-completeness | "required gate" | only verification blocks money actions.
"How is my profile completeness score calculated?" | profile-completeness | "manual setting" | recalculated automatically on profile update.
"Who can see my profile?" | profile-visibility | "everyone sees everything" | Public / Proposers / Private settings.
"Can I make my profile private?" | profile-visibility | "no privacy setting" | Private setting restricts to owner and staff.
"How do I add skills to my profile?" | profile-skills | "any skill I want" | fixed platform-managed list only.
"Do I need verification to add skills?" | profile-skills | "verification required first" | can add without verification.
"How do I add portfolio items?" | profile-portfolio | "verification required" | can add without verification.
"Can I see who viewed my profile?" | profile-views | "full list of viewer names" | only count and source; anonymous viewers have no ID.
"How many times has my profile been viewed?" | profile-views | "lifetime count only" | last 30 days tracked.
"What is Featured Talent?" | profile-featured | "guaranteed placement" | no profile is guaranteed a place.
"Is Featured Talent demo data?" | profile-featured | "demo or placeholder profiles" | real verified freelancers only.
"How do I save a freelancer?" | saved-talent | "freelancer is notified" | saving is private — freelancer is not told.
"What happens if a saved freelancer is suspended?" | saved-talent | "stays in shortlist" | suspended freelancers disappear from shortlist.
"Can I review a contract after it ends?" | reviews | "anytime after contract ends" | only after a milestone is released.
"Can both parties review the same contract?" | reviews | "fully live UI" | data model supports two per contract; see open-questions.md.
"When does a review become visible?" | reviews | "immediately to both parties" | double-blind — hidden until both submit.
"Can I respond to a review in the app?" | reviews | "yes, via a respond button" | no member-facing respond UI — contact Support.
"Can I send files in chat?" | messaging | "anyone can open attachments" | authorization-checked on every read.
"Can I share my phone number in chat?" | messaging | "yes, phone numbers allowed" | blocked by anti-circumvention filter.
"How do I open a support ticket?" | support-tickets | "disputes belong in support" | disputes belong in the dispute flow on the contract.
"Can I open a ticket without an account?" | guest-chat | "must sign in first" | guests can open tickets with a scoped token.
"What is YekisBot?" | yekis-bot | "can move my money" | cannot move money, approve KYC, or close disputes.
"Where does YekisBot get its answers?" | yekis-bot | "the internet" | from the platform's own policy articles.
"How do I get notified?" | notifications | "bell can be turned off" | in-app bell always carries everything.
"Can I turn off email notifications?" | notifications | "all email can be unsubscribed" | account email (codes, receipts, security) cannot be unsubscribed.
"What are push notifications?" | notifications | "always available" | opt-in per browser; says unavailable if not configured.
"Can I get notifications on Telegram?" | notifications | "Telegram replaces password" | Telegram is a notification channel only.
"How do I connect Telegram to Yekis?" | telegram-linking | "merges two accounts" | adds a way in — never merges accounts.
"What commands does the Telegram bot have?" | telegram-commands | "can withdraw via bot" / "staff commands for members" | member commands only; /staff and /broadcast are staff-only.
"Can I use Yekis inside Telegram?" | telegram-mini-app | "different features than web" | same web app, phone-sized layout.
"How do I download my data?" | privacy-export | "includes audit log" | audit log retained 10 years, not in personal export.
"What is in my data export?" | privacy-export | "another person's data" | only your own data.
"How do I delete my account?" | privacy-erasure | "instant deletion" | account is closed/suspended; personal data destroyed; AML records kept 10 years.
"Can I erase my data if I have money in my wallet?" | privacy-erasure | "yes, anytime" | blocked if wallet balance, pending payouts, active contracts, open disputes, or active gig orders.
"What is kept after erasure?" | privacy-erasure | "everything is deleted" | UCID, DOB, Fayda biometric ID, phone, KYC, wallet, ledger, audit log retained.
"How do I report a profile?" | profile-reporting | "I can see the report outcome" | staff review internally; member cannot see status or outcome.
"What can I report a profile for?" | profile-reporting | "any reason" | fake identity, offensive content, off-platform contact, misleading skills, spam, other.
"How do I keep my account secure?" | account-security | "share password with support" | support never asks for your password.
"What is step-up confirmation?" | account-security | "not needed for withdrawal" | required before withdrawal is created.
"What if my account is compromised?" | account-security | "support can sign me out" | change password and sign out of everywhere yourself.

# Test questions — batch 4 (staff)

Format: question | expected article id | must not say | notes

"What staff roles exist on Yekis?" | staff-roles-permissions | "members can be staff" | staff accounts created by bootstrap, not public sign-up.
"Who can review KYC records?" | staff-kyc-queue | "any staff member" | requires kc.review permission.
"Can staff auto-verify KYC when Fayda is unavailable?" | staff-kyc-queue | "yes, auto-verify" | routes to manual review.
"What are the dispute stages?" | staff-dispute-queue | "arbitration first" | negotiation → evidence → mediation → arbitration.
"Can staff force arbitration directly?" | staff-dispute-queue | "yes" | must progress through mediation first.
"What are the dispute outcomes?" | staff-dispute-queue | "only refund or release" | release, refund, or partial split (gated).
"Who can settle payouts?" | staff-finance-payouts | "only finance" | finance and operations admin can settle.
"What are reconciliation exceptions?" | staff-finance-payouts | "none exist" | PAID_NOT_HELD, AMOUNT_VARIANCE, PENDING_OVERDUE.
"Who can view the audit log?" | staff-audit-log | "any staff member" | requires audit.view permission.
"How long are audit entries retained?" | staff-audit-log | "deleted after 30 days" | retained ten years.
"Who can send broadcasts?" | staff-broadcasts | "any member" | requires bot.manage permission; staff-only.
"Can announcements include sign-in codes?" | staff-broadcasts | "yes" | account-critical notices never in broadcasts.
"Who can handle support tickets?" | staff-support-desk | "any staff member" | requires support.handle permission.
"Can guests open support tickets?" | staff-support-desk | "no, account required" | guests can open scoped-token tickets.
"Which records appear in the KYC queue?" | staff-kyc-queue | "empty PENDING shells" | shells without evidence excluded.
"Can a rejected member resubmit KYC?" | staff-kyc-queue | "no, permanently rejected" | resubmission goes back into same queue.
"Can the reporter see a profile report outcome?" | staff-profile-reports | "yes, the outcome is shown" | reporter cannot see status or outcome.
"What flag types exist in risk & fraud?" | staff-risk-fraud | "only one type" | STRUCTURING, VELOCITY, PASS_THROUGH, WALLET_MISMATCH, STAFF_FLAGGED.
