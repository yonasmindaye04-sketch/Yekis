# Yekis Platform — Canonical System Design Documentation

> **Status:** Authoritative System Design Document  
> **Source Code Basis:** Derived directly from `apps/backend/src/`, `apps/frontend/src/`, `apps/backend/prisma/schema.prisma`, and `packages/schemas/`  
> **Last Verified:** 2026-11-13

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Data Model](#2-data-model)
3. [Per-Module Deep Dive (Backend)](#3-per-module-deep-dive)
   - 3.1 [Module: Identity & Authentication](#31-module-identity--authentication-appsbackendsrcmodulesauth)
   - 3.2 [Module: Tiered KYC](#32-module-tiered-kyc-appsbackendsrcmoduleskyc)
   - 3.3 [Module: Jobs, Proposals & Direct Messaging](#33-module-jobs-proposals--direct-messaging-appsbackendsrcmodulesjobs)
   - 3.4 [Module: Contracts & Service Agreements](#34-module-contracts--service-agreements-appsbackendsrcmodulescontracts)
   - 3.5 [Module: Escrow & Wallet](#35-module-escrow--wallet-appsbackendsrcmodulesescrow)
   - 3.6 [Module: Manual Wallet Top-Ups](#36-module-manual-wallet-top-ups-appsbackendsrcmodulestopups)
   - 3.7 [Module: Dispute Resolution](#37-module-dispute-resolution-appsbackendsrcmodulesdisputes)
   - 3.8 [Module: Transaction Monitoring / TMS](#38-module-transaction-monitoring--tms-appsbackendsrcmodulestms)
   - 3.9 [Module: Notifications](#39-module-notifications-appsbackendsrcmodulesnotifications)
   - 3.10 [Module: Support Chat & Direct Messaging](#310-module-support-chat--direct-messaging-appsbackendsrcmoduleschat)
   - 3.11 [Module: Profiles, Skills, Reviews, Portfolio & Featured Talent](#311-module-profiles-skills-reviews-portfolio--featured-talent)
   - 3.12 [Module: Telegram Bot](#312-module-telegram-bot-appsbackendsrcmodulesbot)
   - 3.13 [Module: Gigs & Service Packages](#313-module-gigs--service-packages-appsbackendsrcmodulesgigs)
   - 3.14 [Module: Finance — Ledger, Chart of Accounts & Reconciliation](#314-module-finance--ledger-chart-of-accounts--reconciliation-appsbackendsrcmodulesfinance)
   - 3.15 [Module: Payment Providers & Webhook Ingestion](#315-module-payment-providers--webhook-ingestion)
   - 3.16 [Module: Admin, RBAC & the Ops Console](#316-module-admin-rbac--the-ops-console-appsbackendsrcmodulesadmin)
   - 3.17 [Module: Privacy & Data-Subject Rights](#317-module-privacy--data-subject-rights-appsbackendsrcmodulesprivacy)
   - 3.18 [Module: Search & OpenSearch Integration](#318-module-search--opensearch-integration-appsbackendsrcmodulessearch)
- 3.19 [Module: SLA Enforcement](#319-module-sla-enforcement-appsbackendsrcmodulessla)
   - 3.20 [Module: Workspace Personal Reminders](#320-module-workspace-personal-reminders-appsbackendsrcmodulesreminders)
- 3.21 [Module: Preference Unsubscribe](#321-module-preference-unsubscribe-appsbackendsrcmodulesemail)
- 3.22 [Module: AI Assistant](#322-module-ai-assistant-appsbackendsrcmodulesai)
   - 3.23 [Module: Engagement Events & Member Lifecycle](#323-module-engagement-events--member-lifecycle-appsbackendsrclibengagement)
   - 3.24 [Module: Publish Pipeline](#324-module-publish-pipeline-appsbackendsrcmodulespublishing)
   - 3.25 [Module: AI Support Center](#325-module-ai-support-center-appsfrontendsrcfeaturesai-support)
   - 3.26 [Module: AI Support Control Plane](#326-module-ai-support-control-plane-appsbackendsrcmodulesai-support)
   - 3.27 [Module: Yekis AI Agent](#327-module-yekis-ai-agent-appsbackendsrcmodulesagent)
4. [Cross-Cutting Concerns](#4-cross-cutting-concerns)
   - 4.1 [Authentication & Permission Enforcement Model](#41-authentication--permission-enforcement-model)
   - 4.2 [Audit Logging & Append-Only AML Guarantee](#42-audit-logging--append-only-aml-guarantee)
   - 4.3 [Background Processing & Worker Registry](#43-background-processing--worker-registry)
5. [The End-to-End Trust Loop](#5-the-end-to-end-trust-loop)
6. [Master Relationship & Dependency Diagram](#6-master-relationship--dependency-diagram)
7. [Known Inconsistencies, Stubs & Gaps](#7-known-inconsistencies-stubs--gaps)
8. [Frontend Architecture](#8-frontend-architecture)
   - 8.1 [Entry Point & Runtime Branching](#81-entry-point--runtime-branching-maintsx--apptsx)
   - 8.2 [Telegram Mini App Shell](#82-telegram-mini-app-shell-apptsx)
   - 8.3 [Full Browser Platform](#83-full-browser-platform-fullplatformapptsx)
   - 8.4 [API Client Layer](#84-api-client-layer-appsfrontendsrcapiclientts)
   - 8.5 [Telegram WebApp Hook](#85-telegram-webapp-hook-usetelegramminiappts)
   - 8.6 [Payment Return Handler](#86-payment-return-handler-paymentreturntsx)
   - 8.7 [Frontend Build & Dev Configuration](#87-frontend-build--dev-configuration)
   - 8.8 [The Operations Console](#88-the-operations-console-appsfrontendsrcpagesops)
   - 8.9 [Multilingual Translation Framework](#89-multilingual-translation-framework)
   - 8.10 [Real-Time WebSocket Infrastructure](#810-real-time-websocket-infrastructure)
   - 8.11 [The Workspace Schedule Calendar (Gregorian & Ethiopian Fiscal)](#811-the-workspace-schedule-calendar-gregorian--ethiopian-fiscal)
   - 8.12 [The Workspace Dashboard: Only the Account's Own Records](#812-the-workspace-dashboard-only-the-accounts-own-records)
   - 8.13 [Yekis Guide: Contextual Help, Interactive Tours & Progress Isolation](#813-yekis-guide-contextual-help-interactive-tours--progress-isolation)
9. [Platform Section-by-Section Functional Reference](#9-platform-section-by-section-functional-reference)
   - 9.15 [Gig Marketplace](#915-gig-marketplace)
   - 9.16 [Operations Console](#916-operations-console)
   - 9.17 [Multilingual & Localization Workflow](#917-multilingual--localization-workflow)
   - 9.18 [Telebirr B2C Automated Disbursement & Ledger Rollback](#918-telebirr-b2c-automated-disbursement--ledger-rollback)
10. [Glossary](#10-glossary)

---

## 1. System Overview

**Yekis** is an Ethiopian freelance marketplace platform engineered to facilitate legally binding, escrow-protected digital service contracts between clients and freelancers. Its core trust proposition is an end-to-end guarantee that work is backed by pre-funded escrow locked in an in-platform ledger, governed by digital service agreements generated as immutable PDFs, guarded by tiered Know Your Customer (KYC) identity verification (with biometric deduplication), monitored by automated Anti-Money Laundering / Transaction Monitoring Systems (AML/TMS), and supported by a structured four-stage dispute resolution framework compliant with Ethiopian legal and tax requirements.

### 1.1 High-Level Architecture

```mermaid
flowchart TD
    subgraph Clients["Client Layer"]
        Web["React + Vite Web SPA (Browser)"]
        MiniApp["Telegram Mini App (TMA)"]
        TgBot["Grammy Telegram Bot"]
    end

    subgraph Gateway["API & Middleware Layer (Express + TypeScript)"]
        Router["Express Router /api/v1"]
        AuthMid["JWT Auth & Hard-Block Middleware"]
        StaffMid["Staff Role RBAC Middleware"]
        KycGate["Tiered KYC Enforcement Gate"]
        CircMid["Anti-Circumvention Filter Middleware"]
        RawBody["Raw-Body Webhook Parser"]
    end

    subgraph DomainModules["Core Domain Modules (apps/backend/src/modules/)"]
        AuthMod["Auth & Telegram Module"]
        KycMod["Tiered KYC Module"]
        JobMod["Jobs & Proposals Module"]
        ContractMod["Contracts & PDF Module"]
        EscrowMod["Escrow & Wallet Module"]
        TopUpMod["Manual Top-Up Module"]
        DisputeMod["Dispute Resolution Module"]
        TmsMod["TMS / Compliance Module"]
        ChatMod["Support & Direct Chat Module"]
        ProfileMod["Profiles, Skills & Reviews"]
        BotMod["Bot Handlers & Scenes Module"]
        GigMod["Gig Marketplace Module"]
        FinanceMod["Finance & Ledger Module"]
        AdminMod["Admin & RBAC Module"]
        SearchMod["Search & OpenSearch Module"]
    end

    subgraph AsyncProcessing["Asynchronous Processing Layer (BullMQ)"]
        Q_Auto["auto-release Queue & Worker"]
        Q_GigAuto["gig-auto-release Queue & Worker"]
        Q_Kyc["kyc-refresh Queue & Worker"]
        Q_Notif["notifications Queue & Worker"]
        Q_Tms["tms-scan Queue & Worker"]
        Q_Withholding["withholding-report Queue & Worker"]
        Q_Rev["review-reveal Queue & Worker"]
        Q_Feat["featured-refresh Queue & Worker"]
    end

    subgraph DataStorage["Data & State Persistence"]
        PG[("PostgreSQL\n(Prisma ORM)")]
        RedisDB[("Redis\n(BullMQ & Token Cache)")]
        ObjectStore[("MinIO / S3 WORM\n(Encrypted Private Bucket)")]
        OpenSearchDB[("OpenSearch\n(Faceted Gig & Job Search)")]
    end

    subgraph ExternalServices["External & Integration Adapters"]
        TelebirrGW["Telebirr Gateway\n(C2B Checkout + B2C Disbursement)"]
        CbeGW["CBE Birr Adapter\n(Merchant API & Webhook)"]
        MpesaGW["Safaricom M-Pesa\n(B2C Disbursement & Checkout)"]
        SmsEth["SMS Gateway\n(SMSEthiopia / textbee /\nSMS Gate / httpSMS)"]
        TgApi["Telegram Bot API\n(Grammy 4-Language Engine)"]
        FaydaAPI["Fayda National ID / eSignet\n(OIDC/PAR Integration)"]
        PepAPI["PEP Watchlist Engine\n(Sanctions Screening)"]
    end

    %% Client to API
    Web -->|HTTP / JSON REST| Router
    MiniApp -->|HTTP + Telegram initData| Router
    TgBot -->|Telegram Webhooks / Updates| Router

    %% Router through Middleware
    Router --> AuthMid
    AuthMid --> KycGate
    KycGate --> StaffMid
    Router --> RawBody
    Router --> CircMid

    %% Middleware to Domain Modules
    AuthMid --> AuthMod
    KycGate --> KycMod
    KycGate --> JobMod
    KycGate --> ContractMod
    KycGate --> EscrowMod
    KycGate --> TopUpMod
    KycGate --> DisputeMod
    StaffMid --> TmsMod
    CircMid --> ChatMod
    Router --> ProfileMod
    RawBody --> EscrowMod
    Router --> BotMod

    %% Modules to Storage
    DomainModules -->|Queries & Transactions| PG
    DomainModules -->|Enqueues Delayed/Async Jobs| RedisDB
    DomainModules -->|Presigned Put/Get Object Streams| ObjectStore

    %% Workers
    RedisDB --> Q_Auto
    RedisDB --> Q_Kyc
    RedisDB --> Q_Notif
    RedisDB --> Q_Rev
    RedisDB --> Q_Feat

    Q_Auto -->|Atomic Escrow Release| PG
    Q_Kyc -->|Periodic Review Flags| PG
    Q_Notif -->|Fan-Out Dispatch| DomainModules
    Q_Rev -->|Blind Review Reveal| PG
    Q_Feat -->|Carousel Cache Refresh| PG

    %% Module / Worker Outbound Adapters
    EscrowMod -->|HTTPS + RSA-PSS| TelebirrGW
    EscrowMod -->|HTTPS HMAC| CbeGW
    Q_Notif -->|SMS Dispatch| SmsEth
    Q_Notif -->|Bot Push Messages| TgApi
    KycMod -->|Biometric Verification| FaydaAPI
    KycMod -->|Sanctions Screening| PepAPI
    BotMod -->|Bot Interactions| TgApi
```

---

## 2. Data Model

The data model is implemented in PostgreSQL via Prisma (`apps/backend/prisma/schema.prisma`). It enforces strict relational integrity, WORM-style append-only compliance logging, and monetary storage using non-negative 32-bit integer minor units (ETB cents) to eliminate floating-point rounding errors.

### 2.1 Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o| KycRecord : "has identity profile"
    User ||--o| Wallet : "owns in-platform ledger"
    User ||--o{ ConsentRecord : "grants compliance consents"
    User ||--o{ Job : "posts as Client"
    User ||--o{ Proposal : "submits as Freelancer"
    User ||--o{ Contract : "engages as Client"
    User ||--o{ Contract : "engages as Freelancer"
    User ||--o{ WalletTopUp : "submits manual top-ups"
    User ||--o{ Notification : "receives"
    User ||--o{ AuditLog : "acts in"
    User ||--o{ TransactionFlag : "flagged in AML"
    User ||--o{ UserSkill : "possesses"
    User ||--o{ PortfolioItem : "showcases"
    User ||--o{ UserAvatar : "uploads"
    User ||--o{ Review : "authors (ReviewAuthor)"
    User ||--o{ Review : "receives (ReviewTarget)"
    User ||--o{ FeaturedLog : "featured in"
    User ||--o{ ProfileReport : "reported by / for"
    User ||--o{ Conversation : "creates as support user"
    User ||--o{ Conversation : "assigned as staff"
    User ||--o{ ConversationParticipant : "participates in"
    User ||--o{ ChatMessage : "sends in support"
    User ||--o{ ChatEmailReminder : "reminded about unread chat"
    User ||--o{ DirectMessage : "sends in direct chat"
    User ||--o{ DirectThread : "client in thread"
    User ||--o{ DirectThread : "freelancer in thread"

    KycRecord ||--o{ KycDocument : "contains WORM attachments"
    KycRecord ||--o{ KycReviewEvent : "audit history of decisions"

    Job ||--o{ Proposal : "receives bids"
    Job ||--o| Contract : "transitions into"
    Job ||--o{ DirectThread : "scoped messaging"

    Proposal ||--o| CounterOffer : "negotiated via"

    Contract ||--o{ Milestone : "divided into"
    Contract ||--o| Dispute : "subject to"
    Contract ||--o| Review : "yields mutual review"

    Milestone ||--o{ PaymentTransaction : "funded via"

    Wallet ||--o{ WalletTopUp : "credited by approved top-up"

    Dispute ||--o{ DisputeEvidence : "supported by"

    Conversation ||--o{ ConversationParticipant : "has participants"
    Conversation ||--o{ ChatMessage : "contains messages"
    Conversation ||--o{ ChatEmailReminder : "reminder bookkeeping"

    DirectThread ||--o{ DirectMessage : "contains messages"

    Skill ||--o{ UserSkill : "mapped to users"
    Skill ||--o{ User : "primary skill reference"

    User {
        string id PK
        string ucid UK "Unique Customer ID"
        string email UK
        string phone UK
        string passwordHash
        enum role "CLIENT | FREELANCER | BOTH"
        string languagePreference
        string timezone
        datetime dateOfBirth
        string faydaBiometricId UK
        boolean isSuspended
        enum staffRole "COMPLIANCE_OFFICER | ADMIN"
        enum cachedKycTier "TIER_1 | TIER_2 | TIER_3"
        enum cachedKycStatus "PENDING | UNDER_REVIEW | VERIFIED | REJECTED"
        int totalEarnedNetMinor
        int totalSpentGrossMinor
        string firstName
        string lastName
        string displayName
        string bio
        string avatarUrl
        json avatarCdnUrls
        string primarySkillId FK
        boolean isAvailableForWork
        enum profileVisibility "PUBLIC | PROPOSERS | PRIVATE"
        int profileCompleteness
        int totalJobsCompleted
        int totalJobsPosted
        float ratingAverage
        int ratingCount
        float ratingBayesianScore
        datetime lastFeaturedAt
        int profileViewCount
        bigint telegramUserId UK
        string telegramChatId
        datetime createdAt
        datetime updatedAt
    }

    KycRecord {
        string id PK
        string userId FK,UK
        enum tier "TIER_1 | TIER_2 | TIER_3"
        enum status "PENDING | UNDER_REVIEW | VERIFIED | REJECTED"
        enum highestVerifiedTier "TIER_1 | TIER_2 | TIER_3"
        string fullName
        string documentNumber
        string tin
        string businessRegNumber
        boolean isPepMatch
        datetime pepScreenedAt
        boolean faydaVerificationAttempted
        boolean faydaVerificationSucceeded
        string reviewedByStaffId
        string rejectionReason
        datetime lastVerifiedAt
        datetime nextReviewDueAt
        datetime createdAt
        datetime updatedAt
    }

    KycDocument {
        string id PK
        string kycRecordId FK
        enum documentType "NATIONAL_ID | PASSPORT | DRIVERS_LICENSE | SELFIE_LIVENESS | TIN_CERTIFICATE | BUSINESS_REGISTRATION"
        string storagePath "Object Store WORM key"
        datetime uploadedAt
    }

    KycReviewEvent {
        string id PK
        string kycRecordId FK
        string staffUserId
        enum decision "VERIFIED | REJECTED"
        enum tierAtDecision "TIER_1 | TIER_2 | TIER_3"
        string reason
        datetime createdAt
    }

    Job {
        string id PK
        string clientId FK
        string title
        enum category "WEB_APP_DEVELOPMENT | GRAPHIC_DESIGN | DIGITAL_MARKETING | CONTENT_WRITING | TRANSLATION | DATA_ENTRY"
        string description
        int budgetMinMinor
        int budgetMaxMinor
        datetime deadline
        enum status "OPEN | IN_PROGRESS | COMPLETED | CANCELLED"
        json proposedMilestones
        json screeningQuestions
        datetime createdAt
    }

    Proposal {
        string id PK
        string jobId FK
        string freelancerId FK
        string coverLetter
        int quotedAmountMinor
        int estimatedDays
        json milestoneBreakdown
        json screeningAnswers
        string_array attachmentPaths
        enum status "SUBMITTED | SHORTLISTED | ACCEPTED | REJECTED | WITHDRAWN | COUNTER_OFFERED"
        datetime createdAt
    }

    CounterOffer {
        string id PK
        string proposalId FK,UK
        string proposedByClientId
        int revisedAmountMinor
        int revisedEstimatedDays
        json revisedMilestones
        string message
        string status "PENDING | ACCEPTED | DECLINED"
        datetime createdAt
    }

    Contract {
        string id PK
        string jobId FK,UK
        string clientId FK
        string freelancerId FK
        string templateVersion
        string documentStoragePath
        enum status "ACTIVE | COMPLETED | TERMINATED"
        datetime clientAcceptedAt
        datetime freelancerAcceptedAt
        datetime createdAt
    }

    Milestone {
        string id PK
        string contractId FK
        string title
        int amountMinor
        datetime dueDate
        enum escrowState "PAYMENT_PENDING | ESCROW_HELD | WORK_IN_PROGRESS | SUBMITTED_FOR_REVIEW | ACCEPTED | RELEASED | DISPUTED | REFUNDED | PARTIAL_REFUND"
        datetime submittedAt
        string deliverableUrl
        datetime autoReleaseAt
        datetime releasedAt
        datetime createdAt
    }

    PaymentTransaction {
        string id PK
        string milestoneId FK
        enum provider "TELEBIRR | CHAPA | CBE_BIRR | M_PESA"
        string providerTransactionId UK
        int amountMinor
        string status "PENDING | SUCCESS | FAILED"
        int withholdingTaxMinor
        json rawWebhookPayload
        datetime createdAt
    }

    Wallet {
        string id PK
        string userId FK,UK
        int balanceMinor
        datetime updatedAt
    }

    WalletTopUp {
        string id PK
        string userId FK
        string walletId FK
        enum provider "TELEBIRR | CHAPA | CBE_BIRR | M_PESA"
        int amountMinor
        string referenceNumber
        string receiptImagePath
        enum status "PENDING | APPROVED | REJECTED | FLAGGED"
        string reviewedByStaffId
        string rejectionReason
        datetime reviewedAt
        datetime createdAt
    }

    Dispute {
        string id PK
        string contractId FK,UK
        string milestoneId
        enum category "NON_DELIVERY | LATE_DELIVERY | QUALITY_ISSUE | SCOPE_CREEP | NON_PAYMENT | COMMUNICATION_BREAKDOWN"
        enum stage "NONE | STAGE_1_NEGOTIATION | STAGE_2_EVIDENCE | STAGE_3_MEDIATION | STAGE_4_ARBITRATION | RESOLVED"
        string raisedByUserId
        string description
        datetime negotiationDeadlineAt
        datetime mediationDeadlineAt
        string evidenceBundlePath
        string mediatorRecommendation
        string resolvedByStaffId
        enum resolutionOutcome "RELEASE_TO_FREELANCER | REFUND_TO_CLIENT | PARTIAL_SPLIT"
        int freelancerShareMinor
        datetime resolvedAt
        datetime createdAt
        datetime updatedAt
    }

    DisputeEvidence {
        string id PK
        string disputeId FK
        string submittedByUserId
        string statement
        datetime createdAt
    }

    TransactionFlag {
        string id PK
        string userId FK
        enum type "STRUCTURING | VELOCITY | PASS_THROUGH | WALLET_MISMATCH | STAFF_FLAGGED"
        enum status "PENDING_REVIEW | STR_FILED | DISMISSED"
        json details
        string relatedEntityId
        string reviewedByStaffId
        string reviewNotes
        datetime strFiledAt
        string strReferenceNumber
        datetime createdAt
        datetime updatedAt
    }

    Notification {
        string id PK
        string userId FK
        string type
        string message
        json metadata
        boolean isRead
        datetime smsSentAt
        datetime createdAt
    }

    AuditLog {
        string id PK
        string userId FK
        string eventType
        string entityType
        string entityId
        json metadata
        datetime createdAt
    }

    Conversation {
        string id PK
        string creatorId FK
        string assignedStaffId FK
        string subject
        string status "OPEN | CLOSED"
        datetime createdAt
        datetime updatedAt
    }

    ConversationParticipant {
        string id PK
        string conversationId FK
        string userId FK
        datetime lastReadAt
    }

    ChatMessage {
        string id PK
        string conversationId FK
        string senderId FK
        string body
        string attachmentUrl
        datetime createdAt
    }

    Skill {
        string id PK
        string nameEn
        string nameAm
        enum category "DEVELOPMENT | DESIGN | MARKETING | WRITING | TRANSLATION | DATA_ENTRY | VIDEO_AUDIO | BUSINESS | ENGINEERING | OTHER"
        boolean isActive
        int displayOrder
    }

    UserSkill {
        string id PK
        string userId FK
        string skillId FK
        datetime createdAt
    }

    Review {
        string id PK
        string contractId FK,UK
        string authorId FK
        string targetUserId FK
        int rating
        string comment
        boolean isBlind
        datetime revealedAt
        string response
        datetime respondedAt
        boolean isDisputed
        string disputeReason
        datetime disputeResolvedAt
        enum disputeResolution "REVIEW_REMOVED | REVIEW_EDITED | NO_ACTION"
        string disputedByStaffId
        boolean isEligible
        datetime createdAt
        datetime updatedAt
    }

    PortfolioItem {
        string id PK
        string userId FK
        string title
        string description
        string thumbnailUrl
        string projectUrl
        boolean isActive
        int displayOrder
        datetime createdAt
        datetime updatedAt
    }

    UserAvatar {
        string id PK
        string userId FK
        string contentType
        bytes data
        int sizeBytes
        datetime createdAt
    }

    FeaturedLog {
        string id PK
        string userId FK
        datetime featuredAt
        enum reason "TOP_RATED | RECENTLY_VERIFIED | STAFF_PINNED | CATEGORY_BALANCING | COLD_START"
        enum category "DEVELOPMENT | DESIGN | MARKETING | WRITING | TRANSLATION | DATA_ENTRY | VIDEO_AUDIO | BUSINESS | ENGINEERING | OTHER"
        string pinnedByStaffId
        string notes
    }

    ProfileReport {
        string id PK
        string reporterId
        string reportedUserId FK
        enum reason "FAKE_IDENTITY | OFFENSIVE_CONTENT | OFF_PLATFORM_CONTACT | MISLEADING_SKILLS | SPAM | OTHER"
        string details
        enum status "PENDING | UNDER_REVIEW | RESOLVED_NO_ACTION | RESOLVED_PROFILE_HIDDEN | RESOLVED_PROFILE_BANNED"
        string reviewedByStaffId
        string staffNotes
        datetime resolvedAt
        datetime createdAt
        datetime updatedAt
    }

    ProfileView {
        string id PK
        string viewerId
        string targetUserId
        datetime viewedAt
        string source
    }

    DirectThread {
        string id PK
        string jobId FK
        string clientId FK
        string freelancerId FK
        datetime createdAt
        datetime updatedAt
    }

    DirectMessage {
        string id PK
        string threadId FK
        string senderId FK
        string body
        boolean isRead
        datetime createdAt
    }
```

> **Note on the `PaymentProvider` enum.** The ERD above shows the enum exactly as it
> exists in `schema.prisma`, which is `TELEBIRR | CHAPA | CBE_BIRR | M_PESA`.
> **`CHAPA` and `M_PESA` are inert members.** Chapa was removed from the approved
> payment architecture (PAY-002) and has no adapter, no webhook route and no
> client; M-Pesa is likewise unimplemented. The enum members were left in place
> deliberately — dropping a Postgres enum member requires recreating the type
> and every column that uses it, and the rows that referenced them were
> migrated away already. **Only Telebirr is live.** CBE Birr and M-Pesa clients
> exist but throw `PaymentProviderUnavailableError`.

### 2.2 Model Group Descriptions

1. **Identity & Consents (`User`, `ConsentRecord`):** Manages user accounts, unique customer IDs (`ucid`), login credentials, cached KYC states, cumulative spend/earnings, profile presentation, and mandatory KYC data processing consents.
2. **KYC & Due Diligence (`KycRecord`, `KycDocument`, `KycReviewEvent`):** Encodes the tiered verification system. Documents are stored in an encrypted object store with WORM compliance, while manual staff decisions write immutable `KycReviewEvent` records.
3. **Jobs, Proposals & Direct Negotiation (`Job`, `Proposal`, `CounterOffer`, `DirectThread`, `DirectMessage`):** Handles the marketplace procurement phase. Includes proposal bidding, counter-offers, and contextual client-freelancer thread messaging passed through an anti-circumvention filter.
4. **Contracts & Execution (`Contract`, `Milestone`):** Represents signed legal agreements. When both parties digitally sign, a immutable PDF service agreement is stored, and the associated milestones transition through escrow funding.
5. **Escrow, Payments & Manual Top-Ups (`Wallet`, `WalletTopUp`, `PaymentTransaction`):** Manages financial state. Holds in-platform wallet balances, manual receipt uploads awaiting staff approval, and external payment transaction logs.
6. **Dispute Resolution (`Dispute`, `DisputeEvidence`):** Enforces a four-stage dispute workflow (Negotiation -> Evidence -> Mediation -> Arbitration) for contested milestones, allowing full release, full refund, or partial split.
7. **Compliance & AML (`TransactionFlag`, `AuditLog`):** Transaction monitoring system (TMS) rule flags (structuring, velocity, pass-through, wallet mismatch) and the tamper-resistant system-wide audit trail.
8. **Support & Notifications (`Conversation`, `ConversationParticipant`, `ChatMessage`, `Notification`):** In-app customer support ticketing and asynchronous notification dispatch (in-app, SMS, Telegram).
9. **Talent Discovery, Reviews & Portfolio (`Skill`, `UserSkill`, `Review`, `PortfolioItem`, `FeaturedLog`, `ProfileReport`, `ProfileView`):** Skill taxonomies, portfolio showcases, double-blind reviews with Bayesian scoring, cold-start carousel rotation, and user moderation.

---

## 3. Per-Module Deep Dive

---

### 3.1 Module: Identity & Authentication (`apps/backend/src/modules/auth/`)

* **Purpose:** Handles user registration, age gating (18+ requirement), credential authentication, JWT token issuance (access/refresh), password hashing (Argon2), consent capture, Telegram Mini App session verification, and the **onboarding OTP** that proves control of the signup address before the account exists.
* **Owns Models:** `User`, `ConsentRecord`, `PhoneVerificationCode`, `EmailVerificationCode`.
* **Phase 0 audit (2026-11-20):** `docs/auth/PHASE0_AUTH_AUDIT.md` holds the read-only audit and threat model for the *planned* multi-channel work (email OTP sign-in, Telegram push OTP, optional Google on one account). **None of that plan is implemented** — the module behaves exactly as the audit measured it, including two open defects on the live staging host: email one-time codes are returned in the API response outside `development`, and `/auth/verification/channels` advertises an email channel the host cannot deliver.
* **Post-audit hardening (2026-12-10):** the code-disclosure and channel-reporting defects above are fixed (`isDevCodeDisclosureAllowed`, configuration-derived `isEmailDeliveryConfigured`). The sign-in/sign-up pass added the first-password path for federated accounts, authenticated address replacement, provider-verified email claims, constant-cost login, conflict-safe concurrent provisioning, and a service-level last-credential guard. See `docs/auth/AUTH_HARDENING_2026-12-10.md` and `docs/CHANGELOG.md`. The only Phase 0 item still planned is the server-side refresh-token reuse registry (see §3.1 *Known limitation*).

#### State Machine
Auth does not have a multi-step entity state machine, but enforces an active session gate:
`UNAUTHENTICATED` $\rightarrow$ (Valid Credentials / Verified Telegram initData) $\rightarrow$ `AUTHENTICATED_ACTIVE` $\rightarrow$ (`isSuspended: true`) $\rightarrow$ `FORBIDDEN_SUSPENDED`.

#### Key Flows

##### Flow 1: User Registration with Age Gate & Mandatory Consent
```mermaid
sequenceDiagram
    autonumber
    actor User as Client / Freelancer
    participant API as Auth Router (auth.routes.ts)
    participant Service as Auth Service (auth.service.ts)
    participant DB as PostgreSQL (Prisma)
    participant Audit as Audit Logger (lib/audit.ts)

    User->>API: POST /api/v1/auth/register (RegisterInput)
    API->>Service: registerUser(payload)
    Note over Service: Validates age >= 18 from dateOfBirth<br/>Hashes password with Argon2
    Service->>DB: prisma.$transaction([User.create, ConsentRecord.createMany, Wallet.create, KycRecord.create])
    DB-->>Service: Created User & Wallet
    Service->>Audit: recordAuditEvent("USER_REGISTERED")
    Service-->>API: { user }
    API-->>User: HTTP 202 Accepted (generic body)
    Note over API: A duplicate address or phone returns the same 202 body,<br/>so signup cannot answer "does this account exist?"
```

##### Flow 1b: Onboarding OTP (the signup proof)
```mermaid
sequenceDiagram
    autonumber
    actor User as New user
    participant UI as Onboarding step (OnboardingVerification.tsx)
    participant API as Auth Router (email-verification.routes.ts)
    participant Svc as Email verification service
    participant DB as PostgreSQL (Prisma)
    participant Mail as Mail transport (SMTP or the Brevo HTTPS API)

    UI->>API: GET /api/v1/auth/verification/channels
    API-->>UI: { email: { available }, phone: { available } }
    Note over UI: A host with no SMS key cannot deliver a text.<br/>Offering one anyway dead-ends the signup.
    UI->>API: POST /api/v1/auth/email/code { email }
    Svc->>DB: INSERT EmailVerificationCode (salted SHA-256 of the code)
    Svc->>Mail: sendEmailVerificationCodeEmail(code)
    Mail-->>User: 6-digit code, 10-minute expiry
    UI->>API: POST /api/v1/auth/email/verify { email, code }
    Svc->>DB: stamp verifiedAt
    UI->>API: POST /api/v1/auth/register
    Note over Svc: registerUser adopts the proof:<br/>User.emailVerified = true, emailVerifiedAt = now
```

The proof is raised **before** the account exists, which is why both OTP routes are unauthenticated, and it is attached to the new row by `registerUser`. `User.email` is the login identifier and the destination of every transactional mail, so an unproven address is somebody else's inbox. The SMS phone codes are deliberately left alone: `User.phone` is the payout destination and the withdrawal-approval code is money, so that flow is not weakened to make signup work.

`POST /api/v1/auth/register` also returns the **same 202 body for a duplicate address or phone number** as for a new account. A `409 EMAIL_IN_USE` / `409 PHONE_IN_USE` would have turned signup into a bulk account-enumeration oracle, which is exactly what the public endpoint must not be. The two errors are still raised internally — the route logs them for operators — but the caller learns only "sign in to continue". Timing stays close to the new-account path because the password hash is computed before the uniqueness lookups.

**A code is never disclosed to a reachable host.** The OTP services used to return the code itself in the API response whenever the environment was not `production` — and `staging` is a real, publicly reachable host. On 2026-11-19 the live staging deployment answered `POST /api/v1/auth/email/code` with the six-digit code in the body, so anyone on the internet could ask for a code for **any** address and read it out of the reply; the same rule covered the **withdrawal approval code**, the second factor in front of a payout. The disclosure affordances are now confined to the two environments that are not reachable by the public — `development` (a laptop) and `test` (the automated suite) — by `isDevCodeDisclosureAllowed()` in `config/env.ts`. On `staging` and `production` a code that cannot be delivered is not delivered: the row is deleted and the caller is told the message was not sent.

**The capability endpoint reports the configuration, not the environment name.** `isEmailDeliveryConfigured()` used to answer `true` for anything that was not production, so the live staging host advertised email as available while it had no mail transport at all and the onboarding step dead-ended at the first request. It now answers from the transport configuration, and the phone channel is derived from the SMS key or the Telegram bot in the same way. A host with no provider is a host with no verification channel, and the platform says so rather than pretending.

**The mail transport is chosen by configuration, and an explicit choice never falls back.** `sendEmail` resolves one transport: `smtp`, `brevo`, or — with `EMAIL_TRANSPORT=auto` — SMTP when its credentials are complete, otherwise the Brevo HTTPS API. The API is there because a hosted container may have no outbound SMTP port open at all, while port 443 is already used for everything else the platform does. If the operator says `brevo` and the API key is missing, the answer is "no transport" and the message is reported as undelivered, rather than a quiet switch to another transport: a platform that reports success through a transport nobody configured is how mail gets lost. A transport that is present but failing (an unverified sender, a breached quota, an unreachable server) is a real delivery failure on every environment — the development fallback exists for a host with *no* transport, not for a broken one.

**The address is stored in one canonical form.** `registerUser` lower-cases and trims the address before it is written, and the duplicate check matches it case-insensitively. Every other path that touches `User.email` already uses that form — the login lookup lower-cases it, the OAuth path lower-cases it, and the OTP proof is issued and looked up against it — so storing the address as it was typed would put the row outside all of them. An account registered as `Alice@Example.com` could not sign in, because login searches for `alice@example.com`; and because the account existed by then, every retry hit the duplicate path and failed the same way. The canonical form also means one mailbox cannot end up with two accounts spelled differently. The password-reset lookup uses the same canonical form: a lookup by the raw string is case-sensitive on PostgreSQL and would miss the account entirely, and the person would be told a reset token was on its way when none had been created.

**Both registration collisions answer the same generic `202`.** An address that is already on file and a number that is already on file are different events internally — `DuplicateUserError` means "sign in instead", `PhoneInUseError` means "this registration cannot be created" — but the public route returns the identical `202 {"ok":true,"message":"…"}` for either. A `409 EMAIL_IN_USE` / `409 PHONE_IN_USE` would have turned signup into a bulk account-enumeration oracle: an anonymous caller could ask which addresses and numbers have accounts. The errors are logged for operators, never returned to the caller; support handles the phone dead-end out of band. The same rule applies to `POST /api/v1/auth/email/code` during unauthenticated signup: it issues a code for a registered address exactly like a fresh one, because refusing it would leak the same existence fact. `registerUser` still refuses the duplicate, so the caller cannot create a second account for that address.

**An account can be created from an address alone.** `User.phone` is a non-null unique column because escrow payouts, KYC and the SMS codes depend on it, and the number is the Telebirr / M-Pesa payout destination. It is still **optional at registration**: the Mini App's sign-up offers an address as well as a number, and an account created from an address alone is given the **reserved placeholder** — the `+2510…` block no operator is allocated, which is what the federated sign-ins (Google, Apple, Facebook, Telegram all hand out no number) have always used. Writing a made-up `+2519…` would put somebody else's real subscriber number into the PII store and could collide with a live subscriber, breaking that person's login.

The consequence is honest and worth stating: such an account can use the platform, and it is identified by its address, but it cannot receive a payout until a number is claimed for it. Claiming one is a KYC step, not a sign-up step.

**Sign-in takes an address or a number.** The login route accepts `identifier`, `email` and `phone`, and `normalizeLoginIdentifier` turns a number into `+251…` before the lookup — so `0911223344`, `251911223344` and `+251911223344` all reach the same account. The sign-in form used to be `type="email"`, which made the browser's own validation refuse a number before the request was ever sent; the field now takes either, and sends the value as `identifier`.

**The sign-in budget counts failures, not successes.** `POST /api/v1/auth/login` — and `POST /api/v1/auth/reauth`, which shares the same `loginLimiter` — is capped at 10 requests per 15 minutes per IP. `skipSuccessfulRequests: true` refunds a request that authenticates correctly, so only wrong passwords spend the budget. That distinction is the difference between brute-force protection and a self-lockout: before the flag was set every successful sign-in counted, so switching between four accounts and then signing back in after a reload exhausted the budget, and the API answered `429 TOO_MANY_LOGIN_ATTEMPTS` to a **correct** password until the window expired. The client gives that 429 its own wording ("Too many failed sign-in attempts…") because the generic rate-limit text implied the password was the problem.

##### Flow 2: Telegram Mini App Authentication
```mermaid
sequenceDiagram
    autonumber
    actor TMA as Telegram Mini App
    participant API as Auth Router (auth.routes.ts)
    participant TgService as Telegram Service (telegram.service.ts)
    participant DB as PostgreSQL (Prisma)

    TMA->>API: POST /api/v1/auth/telegram { initData, role }
    API->>TgService: verifyAndAuthenticate(initData, role)
    Note over TgService: Validates HMAC-SHA256 hash using BOT_TOKEN<br/>Checks auth_date freshness (< 24h)
    TgService->>DB: prisma.user.upsert(telegramUserId)
    DB-->>TgService: User Record
    TgService-->>API: { user, accessToken, refreshToken }
    API-->>TMA: HTTP 200 OK
```


##### Flow 1c: The account's own address, verified from Settings
```mermaid
sequenceDiagram
    autonumber
    actor User as Signed-in member
    participant UI as Linked Accounts card (LinkedAccountsCard.tsx)
    participant API as Auth Router (email-verification.routes.ts)
    participant Svc as Email verification service
    participant DB as PostgreSQL (Prisma)

    UI->>API: POST /api/v1/auth/email/verification/start
    Note over API: The address comes from the SIGNED-IN account,<br/>never from the request body.
    API->>DB: SELECT email, emailVerified FROM User
    alt already verified
        API-->>UI: 409 EMAIL_ALREADY_VERIFIED
    else placeholder address
        API-->>UI: 409 EMAIL_NOT_USABLE
    else
        API->>Svc: requestEmailCode(email, userId)
        Svc->>DB: INSERT EmailVerificationCode (salted SHA-256)
        Svc-->>UI: 6-digit code by mail, 10-minute expiry
        UI->>API: POST /api/v1/auth/email/verification/check { code }
        API->>Svc: verifyEmailCode(email, code, userId)
        Svc->>DB: stamp emailVerified + emailVerifiedAt
        Svc->>API: ACCOUNT_EMAIL_VERIFIED audit row
        API-->>UI: { verified: true }
    end
```

The **onboarding** pair (`/email/code`, `/email/verify`) is deliberately unauthenticated: it runs before the account exists, which is why it refuses an address that is already registered — correct for signup, and exactly wrong for a member who is already signed in and has simply never proven the address on their own account. The pair above is the authenticated mirror of the same proof, and it proves the same thing: control of the address that is already on file.

The address is read from the account and never from the body, so the browser cannot ask for a code to somebody else's inbox, and a code issued to one account cannot redeem against another. `User.email` is the login identifier and the destination of every transactional mail, so an unproven address is somebody else's inbox — and every receipt, reset link and dispute notice sent to it goes there.

##### Flow 1d: Connecting a provider to an account that already exists
```mermaid
sequenceDiagram
    autonumber
    actor User as Signed-in member
    participant UI as Linked Accounts card
    participant API as Auth Router
    participant Redis as Redis
    participant Bot as Telegram bot (grammy)

    UI->>API: POST /api/v1/auth/telegram/link/start
    API->>Redis: SET tg_link:{sid} = { userId } EX 300
    API-->>UI: { sid, botUrl: https://t.me/<bot>?start=lk_{sid} }
    UI->>Bot: open the deep link (the member presses Start)
    Note over Bot: The auth middleware does NOT provision an account<br/>for a /start lk_… command — the link names the account.
    Bot->>Redis: GET tg_link:{sid}
    Bot->>Bot: completeTelegramLink(sid, telegramUserId)
    Note over Bot: An UNUSED bot shell holding that Telegram id is<br/>released; an account with activity is refused —<br/>two accounts are never merged.
    Bot->>Redis: SET tg_link:{sid} = linked EX 120
    UI->>API: GET /api/v1/auth/telegram/link/{sid}/status (every 2s)
    API-->>UI: { status: "linked" }
    UI->>API: GET /api/v1/auth/identities
    API-->>UI: { telegram: true }
```

Linking adds a **way in**; it never merges two accounts into one. The session id lives in Redis rather than in Prisma because it exists for minutes, is consumed once and is disposable — TTL is native to Redis and the row is worthless the moment the member either completes or walks away. The status endpoint answers `expired` to anybody but the member who started the link, so it cannot be used to fish for another member's session id.

Three rules make the handshake reach the account the member actually wants:

1. **The payload is a string.** grammY stores a command's argument in `ctx.match` as plain text (`ctx.match = txt.substring(cmd.length + 1).trimStart()`). Reading it as an array (`ctx.match[0]`) yields only the first character, so `/start lk_<sid>` looked like `"l"`, the link branch never ran, and the member got the generic welcome while the dashboard waited for a link that could never arrive. `readCommandPayload()` (`bot/utils/commandPayload.ts`) normalises both shapes.
2. **No shell is provisioned for a link command.** The bot provisions an account the first time somebody opens it, and that shell owns the Telegram id — which would collide with the unique index on `User.telegramUserId` and fail the link. A `/start lk_…` command skips provisioning entirely, because the account is named by the Redis session.
3. **An unused shell is released; a used account is not.** If the Telegram id belongs to another account, the link succeeds only when that account is provably an empty shell the bot auto-provisioned (no password, the synthetic `telegram+<id>@yekis.local` address, no KYC tier, and no jobs, proposals, contracts, messages, gigs or wallet balance). The shell's Telegram identity is released and its synthetic address is renamed so it cannot claim the identity again. Any account with activity is refused with `TELEGRAM_ALREADY_LINKED`, and the session row is marked `conflict` so the dashboard stops polling and says why.

The provider list on the screen is a **registry**, not four hand-written rows: each provider declares the flow it uses to connect (`email_code`, `google_oauth`, `telegram_link`, or none). Adding a provider is one entry plus, at most, one new flow renderer — the row, the status pill, the busy state, the error copy and the accessibility wiring are shared.

##### Flow 1e: Changing the account type
```mermaid
sequenceDiagram
    autonumber
    actor User as Signed-in member
    participant UI as Account type card (AccountTypeCard.tsx)
    participant API as Auth Router (auth.routes.ts)
    participant Svc as Auth service (auth.service.ts)
    participant DB as PostgreSQL (Prisma)

    UI->>API: POST /api/v1/auth/role { role }
    Note over API: requireFreshAuth(180): the credential must be<br/>recent AND strong (password, TOTP, email OTP).
    API->>Svc: switchUserRole(userId, role)
    Svc->>DB: UPDATE User SET role
    Svc->>DB: USER_ROLE_SWITCHED audit row
    API->>API: re-mint the token pair, carrying auth_time and amr over
    API-->>UI: { role, from, accessToken, refreshToken }
    UI->>UI: adopt the new tokens, then re-read /auth/me
```

Registration asks one question — client, freelancer, or both — and the answer is what the account is **for**. People get it wrong honestly: a student signs up as a client to post one job, and a month later the same person picks up freelance work. Forcing a second account for that is how a marketplace ends up with duplicated identities, split ratings and money stranded on an account nobody checks. So the account type is a **changeable property of the account**, not a one-time answer.

Two things it deliberately does not do. It does not **move** anything: contracts, proposals, jobs and escrow keep the type the member held when they were created, because rewriting history to match a new label is how a dispute becomes unanswerable. And it does not mint a fresh credential window: the re-minted token **carries `auth_time` and `amr` over** from the presented one, so a stolen session token does not become "strong and recent" the moment the role changes.

##### Flow 1f: Rescuing an account that has no password and no real address
```mermaid
sequenceDiagram
    autonumber
    actor User as Signed-in member (Telegram or OAuth)
    participant UI as Settings → Security
    participant API as Auth Router
    participant Svc as Auth / email-verification services
    participant DB as PostgreSQL (Prisma)

    Note over User: Telegram sign-up created the row with a sentinel hash,<br/>passwordSetAt = NULL and telegram+<id>@yekis.local
    User->>UI: Set a password (no "current password" field)
    UI->>API: POST /api/v1/auth/password/set { newPassword }
    Note over API: requireRecentAuth(300): a fresh session, NOT a strong factor —<br/>demanding a strong factor here is the deadlock itself.
    API->>Svc: setInitialPassword()
    Svc->>DB: passwordHash, passwordSetAt, sessionVersion++
    API-->>UI: fresh access/refresh with amr=["pwd"]
    Note over User: The account can now pass every requireFreshAuth gate.

    User->>UI: Add an email address
    UI->>API: POST /api/v1/auth/email/address/start { email }
    API->>Svc: startAccountEmailAddressChange()
    Svc-->>User: 6-digit code to the NEW address
    UI->>API: POST /api/v1/auth/email/address/check { email, code }
    Svc->>DB: email, emailVerified = true
    Svc-->>User: security notice to the OLD address (fire-and-forget)
```

A federated account owns no password and — for Telegram — no deliverable address. `change-password` needs the current password and `reset-password` needs a mailbox, so before these two paths the account could never acquire a strong factor: it was permanently refused by every `requireFreshAuth` route (withdrawal, role switch, unlinking its only credential) and permanently unable to link Google, because `linkGoogleToUser` requires the provider address to equal the account address. The fix is two narrowly scoped additions, not a loosening of the money gate:

* **First password** (`POST /auth/password/set`) requires a *recent* session (`requireRecentAuth`), not a strong one. The action only **adds** a credential to an account the caller already controls; `change-password` still requires the current password and `reset-password` still requires mailbox control. On success the row is stamped `passwordSetAt`, `sessionVersion` is bumped, and the response carries a `["pwd"]` pair so the member is immediately step-up capable.
* **Address replacement** (`POST /auth/email/address/start` + `check`) proves a NEW address with the same OTP the platform already trusts. The code is bound to the account, so it cannot be redeemed elsewhere, and the write is refused with `409 EMAIL_IN_USE` if another account already owns the address. Accounts are never merged. The old address receives a security notice; a send failure never undoes a change the member already proved.

**The guard rails were tightened at the same time.** Unlinking Telegram now enforces the last-credential rule in the service, not only in the route, so every caller gets the same answer. The deep-link handshake (`/telegram/link/start`) now requires a recent session: binding an attacker's chat to a stolen long-lived session would give that attacker a durable login, while `requireFreshAuth` would deadlock a passwordless account.

##### Sign-in / sign-up invariants (2026-12-10)

* **Login costs the same whether or not the address exists.** `loginUser` used to skip Argon2 when no row matched and answer in a fraction of the time (~20 ms vs ~38 ms locally). That is a reliable enumeration oracle: the response body was already generic, but the clock was not. The miss path now verifies a cached hash of a random secret (`burnPasswordVerification`) before returning `InvalidCredentialsError`. The per-IP limiter slows sampling; it does not remove the signal.
* **A provider assertion is not a verification.** `OAuthProfile` carries `emailVerified`, and a provider-asserted but unverified address can never be a merge key. Google sets it from `email_verified === true` (the verifier already throws otherwise); Apple previously ignored its `email_verified` claim — now the verifier refuses an unverified Apple mailbox, and provisioning no longer stamps `emailVerified: true` unconditionally. Facebook's Graph response exposes only the confirmed primary address, so its flag is `true` by construction.
* **Concurrent provisioning is idempotent.** Two concurrent first sign-ins used to both observe "no account" and both insert; the loser surfaced a raw Prisma `P2002` as a 500. The OAuth provisioning write now includes the provider id in the same insert, and the loser of a unique race re-reads the winner's row and treats it as a normal sign-in. Telegram registration does the same, so a double-submitted Mini App signup returns the winning session instead of a 500.
* **Only a `phone` collision is retried.** `withPlaceholderPhone` used to retry every `P2002` with a fresh random number; an `email` or `telegramUserId` collision was retried three times and then surfaced raw. It now inspects the constraint target (`uniqueConstraintTargets`) and rethrows anything that is not a phone collision.
* **One password rule everywhere.** Registration, password reset, `POST /auth/password/set` and `POST /auth/change-password` all require **10 characters** (`changePassword` used to accept 8 in both its route schema and its service check, so a member could downgrade the account's password policy after sign-up). The Settings card's strength hint reads from the same number.
* **Mini App `initData` has an explicit freshness window.** `/telegram` and `/telegram/miniapp` read `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` (default 900s) and registration caps it at 600s. The verifier's own default — one hour — is no longer reachable from a route, because the credential is replayed on every app open.
* **Known limitation (unchanged):** refresh tokens rotate but are not tracked in a session registry, so a leaked *old* refresh token stays valid for its remaining lifetime and reuse cannot be detected. The documented `AuthSession` design in `docs/auth/PHASE0_AUTH_AUDIT.md` is not implemented. Revocation is covered by `sessionVersion` (password change, reset, staff action); per-token reuse detection is future work.

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public | Register account, validate age $\ge 18$, record consents, create wallet & KYC record |
| `POST` | `/api/v1/auth/email/code` | Public | Issue the onboarding email OTP. Stores only the salted SHA-256 of the code. The code itself is returned only on a developer machine or in the test suite |
| `POST` | `/api/v1/auth/email/verify` | Public | Check the onboarding email OTP |
| `POST` | `/api/v1/auth/phone/code` | Public | Issue an SMS OTP (payout-number verification, withdrawal approval). The code itself is returned only on a developer machine or in the test suite |
| `POST` | `/api/v1/auth/phone/verify` | Public | Check an SMS OTP |
| `GET` | `/api/v1/auth/verification/channels` | Public | Which OTP channels can deliver on this host |
| `POST` | `/api/v1/auth/login` | Public | Authenticate via email/password, return access & refresh JWTs |
| `POST` | `/api/v1/auth/refresh` | Public (Refresh Token) | Rotate expired access token using valid refresh token |
| `POST` | `/api/v1/auth/telegram` | Public (`initData`) | Validate Telegram WebApp hash and issue JWT session |
| `GET` | `/api/v1/auth/me` | Authenticated | Return authenticated user's record and current KYC status |
| `POST` | `/api/v1/auth/role` | Authenticated + fresh strong session | Change the account type (`CLIENT` / `FREELANCER` / `BOTH`). No historic record is moved; the token pair is re-minted with the credential carried over |
| `POST` | `/api/v1/auth/email/verification/start` | Authenticated | Send a 6-digit code to the address already on the account, so the member can prove it from Settings |
| `POST` | `/api/v1/auth/email/verification/check` | Authenticated | Redeem that code and stamp `emailVerified` / `emailVerifiedAt` |
| `POST` | `/api/v1/auth/email/address/start` | Authenticated + recent session | Send a code to a NEW address the member is claiming, so a federated account can replace its internal `@yekis.local` placeholder |
| `POST` | `/api/v1/auth/email/address/check` | Authenticated + recent session | Redeem the code and write `email` + `emailVerified`; `409 EMAIL_IN_USE` if another account owns it, with a security notice to the old address |
| `POST` | `/api/v1/auth/password/set` | Authenticated + recent session | Give a passwordless (Telegram/OAuth) account its first password; `409 PASSWORD_ALREADY_SET` if one exists. Returns a `["pwd"]` token pair |
| `POST` | `/api/v1/auth/telegram/link/start` | Authenticated + recent session | Mint the one-time bot handshake and return the deep link that connects the Telegram chat |
| `GET` | `/api/v1/auth/telegram/link/:sid/status` | Authenticated | Poll the handshake: `pending` → `linked` → `expired` \| `conflict` |

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/config/env.ts`.
* **Depended on by:** `apps/backend/src/middleware/auth.ts`, `apps/backend/src/modules/bot/bot.service.ts`.

---

### 3.2 Module: Tiered KYC (`apps/backend/src/modules/kyc/`)

* **Purpose:** Implements tiered compliance verification. Tier 1 gates browsing, proposal bidding AND withdrawals; Tier 2 (TIN / Business Reg) is the Phase 4 upgrade that also cuts withholding from 30% to 3%; Tier 3 handles PEP / high-volume enhanced due diligence.
* **Owns Models:** `KycRecord`, `KycDocument`, `KycReviewEvent`.

#### State Machine (`KycStatus` & `KycTier`)

```mermaid
stateDiagram-v2
    [*] --> PENDING: User Registration

    PENDING --> UNDER_REVIEW: submitTier1Documents()\n(kyc.service.ts)
    UNDER_REVIEW --> VERIFIED: reviewKycDecision(VERIFIED)\n[Manual Staff Decision]
    UNDER_REVIEW --> REJECTED: reviewKycDecision(REJECTED)\n[Manual Staff Decision]
    REJECTED --> UNDER_REVIEW: submitTier1Documents() / resubmit

    VERIFIED --> UNDER_REVIEW: requestTier2Upgrade()\n[Submits TIN/Reg]
    VERIFIED --> UNDER_REVIEW: kycRefreshWorker\n[Periodic Review Due]

    state KycTierHierarchy {
        [*] --> TIER_1: Basic National ID / Selfie
        TIER_1 --> TIER_2: Verified TIN / Business Reg
        TIER_2 --> TIER_3: Enhanced Due Diligence / PEP Match
    }
```

#### Key Flows

##### Flow 1: Document Upload & Verification Submission
```mermaid
sequenceDiagram
    autonumber
    actor User as Freelancer / Client
    participant API as KYC Router (kyc.routes.ts)
    participant Service as KYC Service (kyc.service.ts)
    participant Store as Object Store (lib/objectStore.ts)
    participant DB as PostgreSQL (Prisma)
    participant Fayda as Fayda Client [STUBBED]
    participant Pep as PEP Client [STUBBED]

    User->>API: POST /api/v1/kyc/documents (Multipart: file + documentType)
    API->>Store: uploadKycDocument(buffer)
    Store-->>API: storagePath (WORM key)
    API->>Service: recordDocument(documentType, storagePath)
    Service->>DB: KycDocument.create()

    User->>API: POST /api/v1/kyc/submit-tier1 { fullName, documentNumber, dateOfBirth }
    API->>Service: submitTier1(payload)
    Service->>Fayda: verifyWithFayda(docNumber, name, dob)
    Fayda-->>Service: { success, biometricId }
    Service->>Pep: screenForPep(fullName)
    Pep-->>Service: { isMatch }
    Service->>DB: KycRecord.update(status: UNDER_REVIEW, faydaBiometricId)
    API-->>User: HTTP 200 OK (Under Review)
```

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/kyc/status` | Authenticated | Get current user's KYC tier, status, and missing requirements |
| `POST` | `/api/v1/kyc/documents` | Authenticated | Multipart upload of KYC document image/PDF to encrypted WORM storage |
| `POST` | `/api/v1/kyc/submit-tier1` | Authenticated | Submit personal details for Tier 1 automated and manual review |
| `POST` | `/api/v1/kyc/upgrade-tier2` | Authenticated (Tier 1 Verified) | Submit TIN / Business Registration number for Tier 2 (Phase 4 — reduces withholding, not a withdrawal prerequisite) |
| `GET` | `/api/v1/kyc/review-queue` | Staff (`kyc.review`) | Paginated list of submitted KYC records requiring/under review (excludes guest contacts and unsubmitted empty `PENDING` shells) |
| `POST` | `/api/v1/kyc/:targetUserId/review` | Staff (`kyc.review`) | Submit formal KYC decision (`VERIFIED` / `REJECTED`) with audit logging; refuses `409 KYC_NOT_SUBMITTED` on unsubmitted `PENDING` or guest accounts |
| `GET` | `/api/v1/kyc/documents/:documentId/url` | Staff (`kyc.review`) | Generate temporary signed URL to inspect encrypted KYC document |

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/objectStore.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/modules/kyc/fayda.client.ts`, `apps/backend/src/modules/kyc/pep.client.ts`.
* **Depended on by:** `apps/backend/src/middleware/hardBlock.ts`, `apps/backend/src/middleware/requireKycVerified.ts`, `apps/backend/src/queue/kycRefresh.worker.ts`.

---

### 3.3 Module: Jobs, Proposals & Direct Messaging (`apps/backend/src/modules/jobs/`)

* **Purpose:** Handles job posting, search/filtering, freelancer proposal submissions, counter-offers, proposal acceptance, and contextual direct messaging between clients and proposers.
* **Owns Models:** `Job`, `Proposal`, `CounterOffer`, `DirectThread`, `DirectMessage`.

#### State Machines

```mermaid
stateDiagram-v2
    state JobStatus {
        [*] --> OPEN: createJob()
        OPEN --> OPEN: updateJob()
        OPEN --> IN_PROGRESS: acceptProposal()
        OPEN --> CANCELLED: cancelJob()
        IN_PROGRESS --> COMPLETED: All Milestones Released
    }

    state ProposalStatus {
        [*] --> SUBMITTED: submitProposal()
        SUBMITTED --> SHORTLISTED: shortlistProposal()
        SUBMITTED --> REJECTED: rejectProposal()
        SUBMITTED --> COUNTER_OFFERED: createCounterOffer()
        SUBMITTED --> WITHDRAWN: withdrawProposal()
        SHORTLISTED --> ACCEPTED: acceptProposal()\n[Atomic Serialized]
        SHORTLISTED --> REJECTED: Competitor Accepted
    }
```

#### Key Flows

##### Brief editing and the milestone plan

A brief carries a **suggested** milestone plan (`Job.proposedMilestones`), not a
single mandatory delivery. The posting client builds it in the publish form: any
number of rows, each with a title, an amount, and a due date on or before the
brief deadline. The rows must add up to an amount inside the advertised budget
range. `PATCH /api/v1/jobs/:jobId` applies any subset of the create body and
re-checks the **merged** values, because raising the ceiling alone can leave the
stored plan out of range and shortening the deadline can leave a milestone due
after it. Editing is owner-only and `OPEN`-only: accepting a proposal moves the
job to `IN_PROGRESS`, where the scope is part of a signed contract. An edit
records `JOB_UPDATED`, reindexes the brief, broadcasts `jobs:updated`, and
notifies freelancers whose proposals are still `SUBMITTED` or `SHORTLISTED`.

The freelancer is not bound to the client's suggestion. Their proposal carries
its own `milestoneBreakdown`, which must add up to the quoted amount exactly;
that accepted breakdown — not `Job.proposedMilestones` — is what
`createContractFromProposal()` copies into `Milestone` rows.

##### Flow 1: Proposal Submission with Anti-Self-Bidding Guard
```mermaid
sequenceDiagram
    autonumber
    actor Freelancer
    participant API as Jobs Router (jobs.routes.ts)
    participant Service as Proposals Service (proposals.service.ts)
    participant DB as PostgreSQL (Prisma)

    Freelancer->>API: POST /api/v1/jobs/:id/proposals (CreateProposalInput)
    API->>Service: submitProposal(jobId, freelancerId, payload)
    Note over Service: Verifies Freelancer is Tier 1 Verified<br/>Ensures Freelancer is NOT the Job Client<br/>Checks unique constraint [jobId, freelancerId]<br/>Checks every attachmentPath belongs to this freelancer for this job<br/>Checks milestoneBreakdown sums exactly to quotedAmount
    Service->>DB: Proposal.create()
    DB-->>Service: Proposal Record
    API-->>Freelancer: HTTP 201 Created (with attachment metadata)
```

##### Flow 1b: Proposal Attachments — stored, listed, and streamed
```mermaid
sequenceDiagram
    autonumber
    actor Freelancer
    participant API as Jobs Router (jobs.routes.ts)
    participant Store as Object Store (lib/objectStore.ts)
    actor Client
    participant DB as PostgreSQL (Prisma)

    Freelancer->>API: POST /api/v1/jobs/:id/proposals/upload (multipart)
    API->>API: Sanitises the file name, derives the content type from the extension
    API->>Store: PutObject(proposal-attachments/{jobId}/{userId}/{uuid}/{fileName})
    API-->>Freelancer: { path, fileName, contentType, sizeBytes }
    Freelancer->>API: POST /api/v1/jobs/:id/proposals (attachmentPaths: [path])
    API->>DB: Proposal.create(attachmentPaths)
    Client->>API: GET /api/v1/jobs/:id/proposals
    API-->>Client: proposals, each with attachments[{ path, fileName, contentType }]
    Client->>API: GET /api/v1/jobs/proposals/:id/attachments/0
    API->>API: Authorises: the proposal's freelancer or the job's client
    API->>Store: GetObject(path)
    Store-->>API: bytes
    API-->>Client: 200 with the real content type and the original file name
```

The file name is the **last segment of the storage key** (sanitised to a single path
segment by `lib/attachmentFileNames.ts`), so the listing can show "cv.pdf" without a
second metadata table. The name is never used for authorisation: access is decided from
the proposal row that points at the key. The submit endpoint additionally refuses any
path that was not uploaded by this freelancer for this job, so a client cannot attach
another person's CV to its own proposal.

##### Flow 2: Atomic Proposal Acceptance & Contract Creation
```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as Jobs Router (jobs.routes.ts)
    participant PropService as Proposals Service (proposals.service.ts)
    participant ContractService as Contracts Service (contracts.service.ts)
    participant DB as PostgreSQL (Prisma)
    participant Audit as Audit Logger (lib/audit.ts)
    participant Queue as Notification Queue (queue/queues.ts)

    Client->>API: POST /api/v1/jobs/proposals/:id/decision { decision: "ACCEPTED" }
    API->>PropService: acceptProposal(proposalId, clientId)
    Note over PropService: Executes in prisma.$transaction with Serializable isolation
    PropService->>DB: Update winning Proposal -> ACCEPTED
    PropService->>DB: Update competing Proposals -> REJECTED
    PropService->>DB: Update Job -> IN_PROGRESS
    PropService->>ContractService: createContractFromProposal(proposal)
    ContractService->>DB: Contract.create() + Milestone.createMany()
    ContractService->>Audit: recordAuditEvent("CONTRACT_CREATED")
    PropService->>Queue: "proposal-accepted" { jobId, proposalId, contractId }
    PropService-->>API: Contract & Updated Job
    API-->>Client: HTTP 200 OK
```

Accepting is **idempotent**. The first attempt flips the proposal and the job inside the
transaction and creates the contract outside it (PDF rendering and object storage
upload must not hold a DB transaction open). A failed PDF upload does **not** stop the
contract from being created: the `Contract` row is always written, and the document is
rendered again the next time a party opens it (see §3.4, Flow 2). If the contract
itself cannot be written, the proposal stays accepted and is repaired on the next read
of `GET /api/v1/contracts` or `GET /api/v1/jobs/proposals/mine`, or by the start-up
sweep. Retrying the accept returns the contract that exists — or creates it — instead
of the "Proposal is already ACCEPTED" conflict that used to leave the client with no
contract and no way forward.

**Withdrawal and rejection are conditional too.** `withdrawProposal` and the
non-accept branch of `decideProposal` both claim the row with
`updateMany({ where: { id, status: { in: ["SUBMITTED", "SHORTLISTED"] } } })` and
throw `InvalidJobStateError` when `count` is 0. An unconditional write would let a
`REJECTED` or `WITHDRAWN` land on a proposal that another request had just accepted —
or overwrite an accepted row — leaving a contract and an `IN_PROGRESS` job whose
proposal said something else. The accept branch already used the same pattern, so all
three decisions now agree on "exactly one state transition wins".

The job poster's proposal list (`GET /jobs/:id/proposals`) deliberately does **not**
include the applicant's `email`: a client needs a name, avatar, rating and the bid,
not the freelancer's login identifier.


#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/jobs` | Public / Authed | Search and list open jobs with category, budget, and pagination filters |
| `GET` | `/api/v1/jobs/mine` | Authenticated (Client) | List all jobs posted by the authenticated client |
| `POST` | `/api/v1/jobs` | Authenticated (`CLIENT` / `BOTH`, Tier 1) | Create and publish a new job brief with proposed milestones |
| `GET` | `/api/v1/jobs/:id` | Authenticated | Retrieve full job details, screening questions, and proposal counts |
| `POST` | `/api/v1/jobs/:id/proposals` | Authenticated (`FREELANCER`, Tier 1) | Submit a bid proposal with quoted price and milestone breakdown |
| `GET` | `/api/v1/jobs/:id/proposals` | Authenticated (Job Client Only) | List all proposals submitted to a specific job (with attachment metadata) |
| `GET` | `/api/v1/jobs/proposals/mine` | Authenticated (Freelancer) | List all proposals submitted by the current freelancer (with attachment metadata) |
| `POST` | `/api/v1/jobs/:id/proposals/upload` | Authenticated (`FREELANCER` / `BOTH`, Tier 1) | Upload a proposal attachment; returns the storage path and the file metadata. Refused for clients, guests, and the job's own client |
| `GET` | `/api/v1/jobs/proposals/:id/attachments/:index` | Authenticated (the proposal's freelancer or the job's client) | Stream one proposal attachment through the API |
| `POST` | `/api/v1/jobs/proposals/:id/decision` | Authenticated (Job Client Only) | Shortlist, reject, or atomically accept a proposal |
| `POST` | `/api/v1/jobs/proposals/:id/counter` | Authenticated (Job Client Only) | Propose modified milestone amounts or timelines to freelancer |
| `GET` | `/api/v1/jobs/:id/threads` | Authenticated (Party to Job) | List or retrieve direct messaging thread for a specific job |
| `POST` | `/api/v1/jobs/:id/messages` | Authenticated (Party to Job) | Send in-thread message (sanitized for anti-circumvention) |

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/modules/contracts/contracts.service.ts`, `apps/backend/src/middleware/circumvention.middleware.ts`.
* **Depended on by:** `apps/backend/src/modules/contracts/contracts.service.ts`.

---

### 3.4 Module: Contracts & Service Agreements (`apps/backend/src/modules/contracts/`)

* **Purpose:** Manages the legal contract lifecycle between client and freelancer. Compiles dynamic PDF Service Agreements (using `pdf-lib`), collects independent digital signature timestamps, and automatically triggers escrow locking upon mutual execution.
* **Owns Models:** `Contract`.

#### State Machine (`ContractStatus`)

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Proposal Accepted (Generated)

    state ACTIVE {
        [*] --> UNSIGNED: PDF Generated
        UNSIGNED --> CLIENT_SIGNED: acceptContract(Client)
        UNSIGNED --> FREELANCER_SIGNED: acceptContract(Freelancer)
        CLIENT_SIGNED --> FULLY_EXECUTED: acceptContract(Freelancer)
        FREELANCER_SIGNED --> FULLY_EXECUTED: acceptContract(Client)
    }

    FULLY_EXECUTED --> COMPLETED: checkAndUpdateContractCompletion()\n[All Milestones RELEASED/REFUNDED]
    FULLY_EXECUTED --> TERMINATED: Dispute Arbitration / Cancellation
```

#### Key Flows

##### Flow 1: Dual Digital Contract Signing & Auto-Escrow Trigger
```mermaid
sequenceDiagram
    autonumber
    actor Party as Client or Freelancer
    participant API as Contracts Router (contracts.routes.ts)
    participant Service as Contracts Service (contracts.service.ts)
    participant DB as PostgreSQL (Prisma)
    participant Escrow as Escrow Service (escrow/escrow.service.ts)
    participant Queue as BullMQ Notification Queue

    Party->>API: POST /api/v1/contracts/:id/accept
    API->>Service: acceptContract(contractId, userId)
    Service->>DB: Contract.update(clientAcceptedAt or freelancerAcceptedAt)
    Note over Service: Checks if BOTH parties have signed
    alt Both Parties Have Signed (fullyExecuted === true)
        Service->>DB: Check Client Wallet Balance vs Total Milestone Fees
        alt Client Wallet Balance >= Total Required
            Service->>DB: prisma.$transaction([Debit Client Wallet, Update all Milestones -> ESCROW_HELD])
            Service->>Queue: add("escrow-funded", { freelancerId })
        else Balance Insufficient
            Service->>Queue: add("topup-required", { clientId, message: "Please top up wallet" })
        end
    end
    API-->>Party: HTTP 200 OK { fullyExecuted }
```

##### Flow 2: Service Agreement Creation That Cannot Leave a Member Without a Contract

The accept transaction flips the proposal, the losing proposals and the job. The
contract is created **after** that transaction commits — rendering and uploading a
PDF must never hold a database transaction open — and that left a hole: when the
PDF render or the object-store upload threw, the transaction had already
committed, no `Contract` row was ever written, and every screen listed
`Contract` rows. The proposal said "Accepted", the freelancer was told to sign
a Service Agreement, and the Contracts page said "No contracts yet. Accepting a
proposal creates one here."

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as Proposal Route (jobs.routes.ts)
    participant Jobs as Proposals Service (proposals.service.ts)
    participant Contracts as Contracts Service (contracts.service.ts)
    participant Store as Object Store (S3 / MinIO)
    participant DB as PostgreSQL (Prisma)

    Client->>API: POST /api/v1/jobs/proposals/:id/decision { decision: "ACCEPTED" }
    API->>Jobs: decideProposal()
    Jobs->>DB: $transaction(proposal -> ACCEPTED, siblings -> REJECTED, job -> IN_PROGRESS)
    Jobs->>Contracts: ensureContractForAcceptedProposal()
    Contracts->>Contracts: render Service Agreement PDF
    Contracts->>Store: PutObject(contracts/<jobId>/service-agreement-<ts>.pdf)
    alt upload succeeded
        Store-->>Contracts: 200
    else upload failed (store unreachable, bucket missing, render error)
        Contracts->>Contracts: log the failure and keep going
    end
    Contracts->>DB: create Contract + Milestone rows (always)
    Contracts-->>Jobs: { contract }
    Jobs-->>Client: 200 { proposal, contract }
```

* **The contract row is written even when the PDF is not.** `storeServiceAgreement()`
  returns a boolean instead of throwing, so the only way a contract is not created
  is a database failure. The expected storage key is fixed at creation time
  (`contracts/<jobId>/service-agreement-<timestamp>.pdf`).
* **A missing PDF is repaired on read.** Signing a URL never checks that the object
  exists, so `GET /api/v1/contracts/:id/document` `HeadObject`s the key first,
  re-renders and re-uploads to the same key when it is absent, and answers
  **`503 DOCUMENT_UNAVAILABLE`** if that still fails — never a signed URL that
  resolves to `NoSuchKey`. This is also what makes the accept flow's "retry
  accepting" advice safe: the contract exists, so the retry returns it.
* **Acceptances stranded before this fix are reconciled.** `GET /api/v1/contracts`
  (for the caller) and `GET /api/v1/jobs/proposals/mine` (for the freelancer, so
  the "sign the Service Agreement" next step appears) call
  `ensureContractsForAcceptedProposals()` before reading. It looks only at
  `ACCEPTED` proposals whose job has no contract, creates the missing one, moves
  a still-`OPEN` job to `IN_PROGRESS`, and treats a unique-key collision (another
  request won the race) as success. `server.ts` runs the same sweep for 50
  contracts at boot, so a deployment repairs the backlog without waiting for a
  member to open the page.
* **Unencodable text no longer aborts the render.** pdf-lib's standard fonts are
  WinAnsi-only, so one Amharic word or emoji in a brief made the render throw.
  `winAnsiSafe()` replaces only the characters the font cannot encode with `?`,
  and the agreement is still produced.

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/contracts` | Authenticated (Party) | List all contracts associated with the authenticated user; reconciles an accepted proposal that has no contract yet before reading |
| `GET` | `/api/v1/contracts/:id` | Authenticated (Contract Party) | Get contract status, milestone details, and party signatures |
| `GET` | `/api/v1/contracts/:id/document` | Authenticated (Contract Party) | Temporary signed URL for the Service Agreement PDF; regenerates and re-uploads the PDF when the object is missing, `503 DOCUMENT_UNAVAILABLE` when it still cannot be stored |
| `POST` | `/api/v1/contracts/:id/accept` | Authenticated (Contract Party) | Record digital agreement signature timestamp |

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/modules/contracts/serviceAgreement.template.ts`, `apps/backend/src/modules/contracts/contractStorage.ts`, `apps/backend/src/modules/escrow/fees.ts`, `apps/backend/src/queue/queues.ts`.
* **Depended on by:** `apps/backend/src/modules/jobs/proposals.service.ts`, `apps/backend/src/modules/escrow/escrow.service.ts`.

---

### 3.5 Module: Escrow & Wallet (`apps/backend/src/modules/escrow/`)

* **Purpose:** The core financial ledger engine. Manages milestone escrow states, wallet-first escrow funding, delivery submissions, client approvals, auto-release timers, fee and withholding tax splits, provider checkout initiation (Telebirr; CBE Birr and M-Pesa are throwing stubs), and freelancer withdrawals gated on Tier 1 KYC.
* **Owns Models:** `Milestone`, `PaymentTransaction`, `Wallet`.

#### Escrow Funds Flow (Plain-English Narrative)

Funds move through six sequential phases. All amounts are stored and computed as **integer minor units (ETB cents)** — never floating-point — to prevent rounding errors.

**Phase 1 — Client Wallet Top-Up (Before Any Work)**
The client must first load their in-platform wallet with real ETB. They transfer funds via Telebirr, then submit a top-up request (`POST /api/v1/topups`) with a receipt image and the sender reference. A staff member reviews the receipt in the admin panel and either approves or rejects it. On approval, the client's `wallet.balanceMinor` is credited atomically in a Prisma transaction. No funds move automatically — this step is always human-gated.

**Phase 2 — Contract Signing (Trust Lock)**
Both the client and freelancer must digitally accept the contract (`POST /api/v1/contracts/:id/accept`) before any escrow can be funded. The service enforces this: `fundMilestone` and `fundMilestoneFromWallet` both throw `ContractNotFullyExecutedError` if either `clientAcceptedAt` or `freelancerAcceptedAt` is missing. The moment the **second signature** is recorded, the contracts service automatically attempts to fund all `PAYMENT_PENDING` milestones from the client's wallet in a single atomic transaction (wallet debit + all milestone state updates in one `prisma.$transaction`). If the client wallet has insufficient balance, a `"topup-required"` notification is sent instead and the client must fund manually.

**Phase 3 — Escrow Holding (Funds Locked)**
When a milestone is funded — either automatically on contract signing, or manually via `POST /api/v1/escrow/fund-from-wallet` — the client deposits the gross milestone amount (zero deposit surcharge, `PLATFORM_FEE_RATE_CLIENT = 0`). This charge is atomically deducted from their wallet, and the milestone transitions to `ESCROW_HELD`. The freelancer receives a `"escrow-funded"` push notification signalling they can begin work. A TMS structuring check (`runPostFundingChecks`) runs non-blockingly after the state transition to flag any suspicious funding patterns.

**Phase 4 — Work Delivery & Review Window**
The freelancer submits work via `POST /api/v1/escrow/milestones/:id/submit`. The milestone moves to `SUBMITTED_FOR_REVIEW` and two BullMQ jobs are scheduled with deterministic job IDs:
- A **warn job** fires 24 hours before the auto-release deadline (notifying the client their review window is almost up).
- A **release job** fires at the deadline (`AUTO_RELEASE_WINDOW_DAYS` from submission) and calls `releaseMilestoneFunds()` automatically.

Submission and acceptance are money-adjacent writes, so both require `requireFreshAuth(300)` (a password-verified `auth_time` in the last five minutes) in addition to the contract-party check. The client can act in one of two ways before the timer fires: **accept** the work (releases funds immediately) or **raise a dispute** (freezes escrow and cancels both BullMQ jobs).

**Phase 5 — Release & Fee Split**
Whether triggered by the client's explicit acceptance or the auto-release timer, `releaseMilestoneFunds()` executes an atomic three-way transaction:
1. Milestone → `RELEASED` with `releasedAt` timestamp.
2. Freelancer's `wallet.balanceMinor` incremented by `freelancerNetMinor`.
3. Freelancer's lifetime `user.totalEarnedNetMinor` counter incremented (this drives the public profile "total earned" figure independently of the spendable wallet balance).

The **freelancer's net amount** is: `gross − platform fee (7%) − provider fee (0.5%)` = **92.5% of gross**. The provider fee is the cost of moving the money through Telebirr and is collected once, on the transaction gross, at release time — so the platform's overall take is a single 7.5% rather than 7% here plus a surprise deduction at cash-out. Under the MVP launch policy, statutory withholding tax is held at 0% pending formal tax remittance procedures, so there is no withholding deduction. After release, `checkAndUpdateContractCompletion()` checks whether every milestone on the contract has reached a terminal state (`RELEASED`, `REFUNDED`, or `PARTIAL_REFUND`) and marks the contract `COMPLETED` if so.

The release claim is a conditional `updateMany` over an explicit **entry-state allow-list**. Explicit acceptance and the auto-release worker pass `["SUBMITTED_FOR_REVIEW"]` only; dispute resolution and arbitration pass the default `["SUBMITTED_FOR_REVIEW", "DISPUTED"]`. That distinction matters when a dispute is raised while the timer is firing: the release loses the claim and leaves the money frozen for mediation instead of paying the freelancer out from under the process.

**Phase 5b — Dispute Path**
If either party calls `POST /api/v1/disputes` while the milestone is in `ESCROW_HELD`, `WORK_IN_PROGRESS`, or `SUBMITTED_FOR_REVIEW`, the milestone transitions to `DISPUTED` and both BullMQ jobs are cancelled immediately. Funds remain frozen in the escrow ledger (no wallet entries are written) while a three-stage mediation process runs (Negotiation → Admin Review → Mediation). A staff mediator resolves the dispute with one of three outcomes: `RELEASE_TO_FREELANCER` (calls `releaseMilestoneFunds`), `REFUND_TO_CLIENT` (calls `refundMilestoneToClient`, crediting the client's wallet), or `PARTIAL_SPLIT` (calls both with split amounts, milestone → `PARTIAL_REFUND`).

The transition into `DISPUTED` is itself a conditional claim inside the same transaction that creates the dispute row, restricted to the three disputable states. It used to be an unconditional update, so a release that committed between the read and the write could be rewritten back to `DISPUTED` and then settled a second time by a resolver. A count of 0 now aborts before a dispute row exists.

**Phase 6 — Freelancer Withdrawal**
Once funds are in the freelancer's wallet, they can request a payout via `POST /api/v1/escrow/wallet/withdraw`. This endpoint requires **verified KYC** — Tier 1 under the MVP launch policy (`TIN_FEATURE_ENABLED = false`, so the gate resolves to `requireKycVerified("TIER_1")`; Tier 2 is the Phase 4 upgrade) — and `requireFreshAuth(300)`. Funding from the wallet (`POST /api/v1/escrow/fund-from-wallet`) and the deprecated external funding route carry the same fresh-auth requirement. Four additional guards apply:
- **Two-factor approval of the payout.** `POST /api/v1/escrow/wallet/withdraw/otp` sends an SMS code to the number on the account, and the withdrawal requires it as `otpCode`. The code approves one payout, is verified inside the service immediately before the wallet is debited, and is **consumed by the same transaction as the debit** (`deleteMany` is the atomic claim). A second request holding the same code loses the claim, sees zero consumed rows, and aborts before any money moves; a later failure rolls the deletion back so a legitimate retry can still use the approval. A phone-*verification* code cannot approve a payout — `PhoneVerificationCode.purpose` keeps the two separate.
- If the user is the paying party on an active contract milestone or an open dispute, the withdrawal is blocked entirely (`ActiveContractWithdrawalBlockedError`).
- **Wallet-mismatch check (hard block):** If the payout destination account does not match the identity on the KYC record, the withdrawal is held for compliance review and returns HTTP 202 (`HELD_FOR_REVIEW`). Funds are not moved.
- **Pass-through check (soft flag):** If the withdrawal looks like an immediate pass-through (funds in → funds out with no real activity), a `TransactionFlag` is created for staff review but the withdrawal is not blocked.

On a clean pass the wallet is debited, a `PayoutTransaction` is created, and the platform calls the provider's disbursement API: **Telebirr B2C `initiateDisbursement()`** (`apps/backend/src/modules/escrow/providers/telebirr.client.ts:449`) is implemented and is what the withdrawal path actually calls. A confirmed disbursement posts the balanced double-entry journal in the same transaction as the payout confirmation; an immediate provider refusal rolls the wallet debit back and marks the payout `FAILED`.

#### State Machine (`EscrowState`)

```mermaid
stateDiagram-v2
    [*] --> PAYMENT_PENDING: Contract Created

    PAYMENT_PENDING --> ESCROW_HELD: fundMilestoneFromWallet() / Auto-Fund on Signing
    PAYMENT_PENDING --> ESCROW_HELD: handlePaymentWebhook(SUCCESS)\n[Legacy C2B Redirect]

    ESCROW_HELD --> WORK_IN_PROGRESS: Freelancer Commences Work
    ESCROW_HELD --> SUBMITTED_FOR_REVIEW: submitMilestone()\n[Schedules BullMQ 7-Day Auto-Release]
    WORK_IN_PROGRESS --> SUBMITTED_FOR_REVIEW: submitMilestone()

    SUBMITTED_FOR_REVIEW --> RELEASED: acceptMilestone()\n[Client Manual Approval]
    SUBMITTED_FOR_REVIEW --> RELEASED: autoReleaseWorker\n[7-Day Timer Expires]
    
    SUBMITTED_FOR_REVIEW --> DISPUTED: raiseDispute()\n[Dispute Module Trigger]
    ESCROW_HELD --> DISPUTED: raiseDispute()
    WORK_IN_PROGRESS --> DISPUTED: raiseDispute()

    DISPUTED --> RELEASED: resolveDispute(RELEASE_TO_FREELANCER)
    DISPUTED --> REFUNDED: resolveDispute(REFUND_TO_CLIENT)
    DISPUTED --> PARTIAL_REFUND: resolveDispute(PARTIAL_SPLIT)
```

#### Financial Split Logic (`calculateFees` in `fees.ts`)
* **Gross Milestone Amount:** $M$
* **Client Total Charge:** $M$ (zero client surcharge; `PLATFORM_FEE_RATE_CLIENT = 0`).
* **Platform Fee from Freelancer:** $M \times 7\%$ (`PLATFORM_FEE_RATE_FREELANCER = 0.07`).
* **Provider (disbursement) Fee:** $M \times 0.5\%$ (`PAYMENT_PROVIDER_FEE_RATE = 0.005`) — the cost of moving the money through Telebirr, collected once on the transaction gross at release and credited to `REVENUE-DISBURSEMENT-FEES`.
* **Withholding Tax:** Held at 0% for MVP launch (`TIN_FEATURE_ENABLED = false`).
* **Net Credited to Freelancer Wallet:** $M - \text{Platform Fee} - \text{Provider Fee} = M \times 92.5\%$.
* **Platform's overall take:** $7.5\%$ of the gross ($7\%$ commission + $0.5\%$ provider fee) — a single number, not a surprise at cash-out.

#### Key Flows

##### Flow 1: Wallet-First Escrow Funding
```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as Escrow Router (escrow.routes.ts)
    participant Service as Escrow Service (escrow.service.ts)
    participant DB as PostgreSQL (Prisma)
    participant Queue as BullMQ Notifications
    participant TMS as TMS Service (tms/tms.service.ts)

    Client->>API: POST /api/v1/escrow/fund-from-wallet { milestoneId }
    API->>Service: fundMilestoneFromWallet(clientId, milestoneId)
    Note over Service: Calculates Client Total Charge (Gross + 0% client surcharge)<br/>Verifies client.wallet.balanceMinor >= totalCharge
    Service->>DB: prisma.$transaction([Wallet.decrement(totalCharge), Milestone.update(ESCROW_HELD)])
    Service->>Queue: add("escrow-funded", { freelancerId })
    Service->>TMS: runPostFundingChecks(clientId)
    API-->>Client: HTTP 200 OK (Milestone: ESCROW_HELD)
```

##### Flow 2: Milestone Delivery, Auto-Release Timer & Acceptance
```mermaid
sequenceDiagram
    autonumber
    actor Freelancer
    actor Client
    participant API as Escrow Router (escrow.routes.ts)
    participant Service as Escrow Service (escrow.service.ts)
    participant DB as PostgreSQL (Prisma)
    participant AutoQ as BullMQ Auto-Release Queue
    participant Worker as Auto-Release Worker

    Freelancer->>API: POST /api/v1/escrow/milestones/:id/submit { deliverableUrl }
    API->>Service: submitMilestone(freelancerId, milestoneId, url)
    Service->>DB: Milestone.update(SUBMITTED_FOR_REVIEW, autoReleaseAt: now + 7 days)
    Service->>AutoQ: add("warn", delay: 4 days)
    Service->>AutoQ: add("release", delay: 7 days)
    API-->>Freelancer: HTTP 200 OK

    alt Client Manually Accepts
        Client->>API: POST /api/v1/escrow/milestones/:id/accept
        API->>Service: acceptMilestone(clientId, milestoneId)
        Service->>DB: prisma.$transaction([Milestone.update(RELEASED), Wallet.increment(freelancerNet)])
        API-->>Client: HTTP 200 OK
    else Auto-Release Timer Fires
        Worker->>Service: releaseMilestoneFunds(milestoneId, freelancerId, amount)
        Service->>DB: prisma.$transaction([Milestone.update(RELEASED), Wallet.increment(freelancerNet)])
    end
```

##### Flow 3: Freelancer Withdrawal with TMS Wallet Mismatch Guard
```mermaid
sequenceDiagram
    autonumber
    actor Freelancer
    participant API as Escrow Router (escrow.routes.ts)
    participant Service as Escrow Service (escrow.service.ts)
    participant TMS as TMS Service (tms/tms.service.ts)
    participant DB as PostgreSQL (Prisma)

    Freelancer->>API: POST /api/v1/escrow/wallet/withdraw/otp
    API->>Freelancer: SMS approval code (one payout)
    Freelancer->>API: POST /api/v1/escrow/wallet/withdraw { amountMinor, provider, payoutAccountIdentifier, otpCode }
    Note over API: Verified Tier 1 KYC Required (requireKycVerified("TIER_1"))
    Note over API: requireFreshAuth(300) — the session must be recent
    API->>Service: withdrawFromWallet(...)
    Note over Service: If User is the paying party, verifies NO active contracts/disputes exist
    Service->>TMS: checkWalletMismatch(userId, payoutAccountIdentifier)
    alt Phone/Account Mismatch Detected
        TMS->>DB: TransactionFlag.create(WALLET_MISMATCH, PENDING_REVIEW)
        TMS-->>Service: throws WithdrawalHeldForReviewError
        Service-->>API: Error Caught
        API-->>Freelancer: HTTP 202 Accepted { error: "HELD_FOR_REVIEW" }
    else Valid Match
        Service->>Service: verifyWithdrawalOtp(otpCode) — consumed on success
        Service->>TMS: runPassThroughCheck()
        Service->>DB: Wallet.decrement(amountMinor) + PayoutTransaction.create (one transaction)
        Service->>Telebirr: initiateDisbursement(amountMinor, recipientPhone, referenceId)
        alt Provider Confirms
            Service->>DB: Payout.status = CONFIRMED + ledger journal (one transaction)
            API-->>Freelancer: HTTP 200 OK { payoutId, status: "CONFIRMED" }
        else Provider Rejects
            Service->>DB: Wallet.re-credit + Payout.status = FAILED
            API-->>Freelancer: HTTP 5xx { error: "INTERNAL_ERROR" }
        end
    end
```

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/escrow/fund-from-wallet` | Authenticated (Client, Tier 1) | Atomically deduct milestone charge from client wallet and set `ESCROW_HELD` |
| `POST` | `/api/v1/escrow/fund` | Authenticated (Client, Tier 1) | (Deprecated C2B) Initiate external provider redirect payment |
| `GET` | `/api/v1/escrow/wallet` | Authenticated | Return authenticated user's current wallet `balanceMinor` |
| `GET` | `/api/v1/escrow/milestones` | Authenticated | List all milestones across user's contracts |
| `POST` | `/api/v1/escrow/milestones/:id/submit` | Authenticated (Contract Freelancer) | Submit milestone deliverable, schedule 7-day BullMQ auto-release |
| `POST` | `/api/v1/escrow/milestones/:id/accept` | Authenticated (Contract Client) | Manually approve deliverable and release funds net of fees/tax |
| `POST` | `/api/v1/escrow/wallet/withdraw/otp` | Authenticated (Tier 1 Verified) | Send the SMS code that approves one payout |
| `POST` | `/api/v1/escrow/wallet/withdraw` | Authenticated (Tier 1 Verified, fresh auth) | Request payout to Telebirr; requires `otpCode`; runs TMS checks and active-contract blocks |
| `POST` | `/api/v1/webhooks/telebirr` | Public (Raw Body, RSA-PSS Sign) | Ingest Telebirr payment webhooks, verify RSA-PSS body signature, update escrow |
| `POST` | `/api/v1/webhooks/cbe` | Public (Raw Body, HMAC Header) | Ingest CBE payment webhooks [STUBBED] |

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/queue/queues.ts`, `apps/backend/src/modules/tms/tms.service.ts`, `apps/backend/src/modules/escrow/fees.ts`, `apps/backend/src/modules/escrow/providers/telebirr.client.ts`.
* **Depended on by:** `apps/backend/src/queue/autoRelease.worker.ts`, `apps/backend/src/modules/contracts/contracts.service.ts`, `apps/backend/src/modules/disputes/dispute.service.ts`.

---

### 3.6 Module: Manual Wallet Top-Ups (`apps/backend/src/modules/topups/`)

* **Purpose:** Provides a manual bank receipt upload flow for funding in-platform wallets. Clients deposit directly into the platform's Telebirr or CBE corporate bank accounts, upload receipt screenshots with reference numbers, which staff review and verify before crediting `Wallet.balanceMinor`.
* **Owns Models:** `WalletTopUp`.

#### State Machine (`TopUpStatus`)

```mermaid
stateDiagram-v2
    [*] --> PENDING: submitTopUp()
    PENDING --> APPROVED: approveTopUp()\n[Staff Review -> Credits Wallet]
    PENDING --> REJECTED: rejectTopUp()\n[Staff Review -> Reason Logged]
    PENDING --> FLAGGED: flagTopUpSuspicious()\n[Creates TMS TransactionFlag]
    FLAGGED --> APPROVED: approveTopUp()\n[Compliance Clearance -> Credits Wallet]
    FLAGGED --> REJECTED: rejectTopUp()\n[Compliance Dismissal]
    CHECKOUT_PENDING --> APPROVED: handleTopUpWebhook()\n[Provider SUCCESS -> Credits Wallet]
    CHECKOUT_PENDING --> REJECTED: handleTopUpWebhook()\n[Provider FAILED]
    CHECKOUT_PENDING --> PENDING: attachReceiptToTopUp()\n[Manual receipt fallback]
```

`FLAGGED` is a **hold, not a verdict**. Both decision endpoints accept `PENDING` **or** `FLAGGED` and claim the row with a status predicate (`status IN ('PENDING','FLAGGED')`), so a clearance credits the wallet exactly once and a dismissal rejects it. Until this was allowed, flagging a top-up was a one-way door: the state diagram above promised a way out that no endpoint implemented, and a transfer flagged by mistake could never be credited. `CHECKOUT_PENDING` is deliberately **not** decidable by staff — only a verified provider callback or an attached manual receipt can move it.

#### One transfer, one credit (`submitTopUp` / `attachReceiptToTopUp`)

The provider reference printed on the receipt identifies one real bank transfer, so the same value can be in flight only once per user. `submitTopUp` normalises the reference (`trim()`, schema `z.string().trim()`) and refuses a reference that is already attached to a row in `PENDING`, `CHECKOUT_PENDING`, `APPROVED` or `FLAGGED` with **409 `DUPLICATE_REFERENCE`** (a code-only body — this router never serialises an exception message). The comparison runs in SQL — `lower(btrim("referenceNumber")) = lower(btrim($1))` — because the column must be normalised too, not only the incoming value. The check runs before the receipt upload (so a refused submission leaves no orphaned object) **and again inside a `prisma.$transaction` under `pg_advisory_xact_lock(hashtext('topup-ref:<userId>:<ref>'), hashtext('wallet-topup'))`**, because two concurrent POSTs would otherwise both see "no duplicate" and both insert. `attachReceiptToTopUp` applies the same guard while converting a `CHECKOUT_PENDING` row, so the two paths cannot produce a duplicate pair either. A **`REJECTED` reference may be resubmitted**: a receipt can be rejected for a bad photograph while the transfer itself was real.

Before this guard, two submissions of one bank transfer created two independent rows, each of which `approveTopUp` would credit — the wallet could be credited twice for one deposit. The wallet form marks the reference input invalid (`aria-invalid`, `aria-describedby` pointing at the hint) and keeps the entry, so the user can open **Recent top-ups** instead of retrying.

```mermaid
sequenceDiagram
    participant U as Client
    participant API as POST /wallet/topups
    participant DB as Postgres
    U->>API: amount, provider, reference, receipt
    API->>DB: SELECT ... WHERE userId AND lower(btrim(ref)) = ... AND status IN (active)
    alt active row exists
        DB-->>API: row
        API-->>U: 409 DUPLICATE_REFERENCE
    else no active row
        API->>API: uploadTopUpReceipt()
        API->>DB: BEGIN; pg_advisory_xact_lock(...)
        API->>DB: re-check, then INSERT WalletTopUp (PENDING)
        DB-->>API: COMMIT
        API-->>U: 201 PENDING
    end
```

#### What a receipt is allowed to be (`lib/receiptFile.ts`)

A receipt is uploaded by a member and later opened by a reviewer through a short-lived signed URL, so the bytes decide what the object-store origin serves back. The route accepts four declared types — `image/jpeg`, `image/png`, `image/webp`, `application/pdf` — and then checks the **first bytes** agree: JPEG `FF D8 FF`, the PNG signature, `RIFF….WEBP`, or `%PDF-`. The stored `ContentType` is the detected one, not the declared one. Any other declared type answers `400 UNSUPPORTED_RECEIPT_TYPE`; a mismatch between claim and bytes answers `400 RECEIPT_CONTENT_MISMATCH`; an empty part is `400 EMPTY_RECEIPT_FILE`; and a file over the 8 MB multer limit is mapped to `413 FILE_TOO_LARGE` instead of falling through to a generic 500. Without the content check any account could store an HTML or SVG document and have it served from the bucket.

#### Wallet documents are statements, not invoices (`components/FiscalDocumentModal.tsx`)

The wallet's **Receipt** action opens the member's uploaded top-up evidence through
a signed, time-limited URL. The separate movement action opens
`FiscalDocumentSheet`, which deliberately renders one of two documents:
`WALLET_STATEMENT` (transaction, type, direction, date, movement id, reference,
rail, amount, fee and net movement) or `FEE_ESTIMATE` (principal, fee and total at
today's rate). Both say on the page that they are not a tax invoice or
payment-provider receipt, and the estimate says fees are confirmed again at
checkout. Status is bold bordered text, not a tinted pill. **Print / Save PDF**
renders a body-level copy of the card with `createPortal` + `flushSync`, sets
`@page` margins and print colours, and prints only that copy; Ctrl+P is handled by
`beforeprint`/`afterprint`.

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/wallet/topups` | Authenticated | List all top-up requests submitted by the authenticated user |
| `POST` | `/api/v1/wallet/topups` | Authenticated (Multipart) | Submit receipt image, provider (`TELEBIRR` / `CBE_BIRR`), reference, and amount |
| `GET` | `/api/v1/wallet/topups/admin/queue` | Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | View pending top-up review queue with user details |
| `POST` | `/api/v1/wallet/topups/admin/:id/decision`| Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | Approve (credits wallet atomically) or reject top-up |
| `POST` | `/api/v1/wallet/topups/admin/:id/flag` | Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | Mark top-up as suspicious and generate TMS AML flag |
| `GET` | `/api/v1/wallet/topups/admin/:id/receipt-url`| Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | Generate short-lived presigned URL to view receipt image |

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/objectStore.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/modules/tms/tms.service.ts`.
* **Depended on by:** Mounted at `/api/v1/wallet/topups`.

---

### 3.7 Module: Dispute Resolution (`apps/backend/src/modules/disputes/`)

* **Purpose:** Implements a structured four-stage escalation procedure for contested milestones. Allows direct negotiation, evidence submission bundles, staff mediation, and AACCSA-aligned arbitration.
* **Owns Models:** `Dispute`, `DisputeEvidence`.

#### State Machine (`DisputeStage`)

```mermaid
stateDiagram-v2
    [*] --> STAGE_1_NEGOTIATION: raiseDispute()\n[Freezes Milestone -> DISPUTED]
    
    STAGE_1_NEGOTIATION --> STAGE_2_EVIDENCE: escalateToEvidence()\n[7-Day Direct Negotiation Window Expires]
    STAGE_2_EVIDENCE --> STAGE_3_MEDIATION: submitEvidence() -> Escalate\n[Evidence Bundle Compiled]
    STAGE_3_MEDIATION --> STAGE_4_ARBITRATION: escalateToArbitration()\n[Mediation Fails / Legal Demand]

    STAGE_1_NEGOTIATION --> RESOLVED: resolveDispute()\n[Mutual Agreement]
    STAGE_3_MEDIATION --> RESOLVED: resolveDispute()\n[Mediator Staff Ruling]
    STAGE_4_ARBITRATION --> RESOLVED: resolveDispute()\n[Arbitration Award]

    state ResolutionOutcomes {
        RESOLVED --> RELEASE_TO_FREELANCER: Milestone Released -> 100% to Freelancer
        RESOLVED --> REFUND_TO_CLIENT: Milestone Refunded -> 100% to Client Wallet
        RESOLVED --> PARTIAL_SPLIT: Split -> X to Freelancer, (Amount - X) to Client
    }
```

#### Key Flows

##### Flow 1: Raising a Dispute & Freezing Escrow
```mermaid
sequenceDiagram
    autonumber
    actor Party as Client or Freelancer
    participant API as Dispute Router (dispute.routes.ts)
    participant Service as Dispute Service (dispute.service.ts)
    participant DB as PostgreSQL (Prisma)
    participant Queue as BullMQ Notifications

    Party->>API: POST /api/v1/disputes (RaiseDisputeInput)
    API->>Service: raiseDispute(userId, contractId, milestoneId, category, description)
    Note over Service: Validates milestone state is ESCROW_HELD, WORK_IN_PROGRESS, or SUBMITTED_FOR_REVIEW<br/>Ensures no existing active dispute exists on contract
    Service->>DB: prisma.$transaction: Milestone.updateMany(DISPUTED WHERE state IN the three disputable states) + Dispute.create(STAGE_1_NEGOTIATION)
    Note over DB: count = 0 means a release or settlement won the race,<br/>so the transaction rolls back and no dispute row is created
    Service->>Queue: add("dispute-raised", { contractId, milestoneId })
    API-->>Party: HTTP 201 Created (Dispute Record)
```

Mutual withdrawal/direct settlement (`POST /api/v1/disputes/:disputeId/withdraw`,
fresh auth required) is a two-step agreement. The first party's proposal is written with a
conditional `updateMany` restricted to `withdrawalRequestedByUserId: null`, so two
simultaneous proposals cannot silently overwrite each other; the loser re-reads and is
treated as the confirming party. Confirmation then marks `withdrawalConfirmedAt` and calls
`resolveDispute`, whose own conditional claim is what actually moves the money, so exactly
one settlement can take effect even if both parties confirm at once.

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/disputes` | Authenticated | List all disputes involving the authenticated user |
| `GET` | `/api/v1/disputes/:id` | Authenticated (Dispute Party / Staff) | Get dispute timeline, evidence, and mediator recommendations |
| `POST` | `/api/v1/disputes` | Authenticated (Contract Party) | Raise dispute on a funded milestone (freezes escrow) |
| `POST` | `/api/v1/disputes/:id/evidence` | Authenticated (Dispute Party) | Submit statement/evidence during Stage 2 |
| `POST` | `/api/v1/disputes/:id/escalate` | Authenticated (Dispute Party) | Escalate from Negotiation $\rightarrow$ Evidence or Evidence $\rightarrow$ Mediation |
| `POST` | `/api/v1/disputes/:disputeId/withdraw` | Authenticated (Dispute Party), fresh auth (5 min) | Propose or confirm a mutual withdrawal/direct settlement with the matching outcome and split |
| `GET` | `/api/v1/disputes/admin/queue` | Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | List disputes in Stage 3 Mediation requiring staff resolution |
| `POST` | `/api/v1/disputes/admin/:id/resolve`| Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | Execute binding outcome (`RELEASE_TO_FREELANCER`, `REFUND_TO_CLIENT`, `PARTIAL_SPLIT`) |
| `POST` | `/api/v1/disputes/admin/:id/arbitrate`| Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | Escalate complex legal claim to Stage 4 AACCSA arbitration |

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/queue/queues.ts`, `apps/backend/src/modules/escrow/escrow.service.ts`.
* **Depended on by:** Mounted at `/api/v1/disputes`.

---

### 3.8 Module: Transaction Monitoring / TMS (`apps/backend/src/modules/tms/`)

* **Purpose:** Implements automated Anti-Money Laundering (AML) heuristics. Detects payment structuring, velocity spikes, pass-through withdrawals, and wallet mismatches. Provides staff queue for human investigation and recording Suspicious Transaction Report (STR) filings with the Financial Intelligence Center (FIC).
* **Owns Models:** `TransactionFlag`.

#### AML Rule Matrix
| Rule Type | Evaluated At | Heuristic / Threshold | Action |
|---|---|---|---|
| `STRUCTURING` | Escrow Funding (`runStructuringCheck`) | $\ge 3$ payments within 72h (`TMS_STRUCTURING_WINDOW_HOURS = 72`) each between ETB 9,000 and ETB 9,999.99 (just below the ETB 10,000 withholding threshold). | **Flags** user for review (Non-blocking). |
| `VELOCITY` | Escrow Release (`runVelocityCheck`) | $\ge 20$ completed milestones (`TMS_VELOCITY_MILESTONE_THRESHOLD = 20`) within 48h (`TMS_VELOCITY_WINDOW_HOURS = 48`). | **Flags** freelancer for review (Non-blocking). |
| `PASS_THROUGH`| Withdrawal (`runPassThroughCheck`) | Withdrawal amount $\ge 90\%$ of recent milestone release within 24h (`TMS_PASS_THROUGH_WINDOW_HOURS = 24`) with 0 other active contracts. | **Flags** user for review (Non-blocking). |
| `WALLET_MISMATCH`| Withdrawal (`checkWalletMismatch`) | Payout phone or bank account number does not match user's registered/verified phone number. | **BLOCKS** withdrawal (`WithdrawalHeldForReviewError`, HTTP 202) & creates flag. |
| `STAFF_FLAGGED`| Manual Top-Up Review | Staff manually identifies fraudulent/suspicious deposit receipt. | **Flags** top-up and user (Manual). |

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/tms/queue` | Staff (`tms.review`) | Query AML flag queue with status, type, search, overdue and single-flag filters; returns queue-wide KPI `stats` |
| `GET` | `/api/v1/tms/activity` | Staff (`tms.review`) | Get the compliance action audit feed |
| `POST` | `/api/v1/tms/:flagId/file-str` | Staff (`tms.review`) | Record manual STR regulatory filing with FIC reference number |
| `POST` | `/api/v1/tms/:flagId/dismiss` | Staff (`tms.review`) | Dismiss flag after human investigation with mandatory notes |
| `POST` | `/api/v1/tms/users/:userId/lift-hold` | Staff (`tms.review`) | Lift a compliance hold from the member's account |

`GET /api/v1/tms/queue` returns `{ items, total, page, pageSize, stats }`. With no `status` the list keeps its `PENDING_REVIEW` default; `status=ALL` returns every status, `overdue=true` narrows to pending flags whose `strDeadlineAt` is before now, and `flagId` loads one exact flag for a deep link without applying the queue's status/search/type filters. The `stats` block is computed on the whole queue, independent of the active search, filters and page: `awaitingReview` counts pending flags, `criticalAlerts` pending `WALLET_MISMATCH` flags, `strOverdue` pending flags past their STR deadline, and `strFiled` flags in `STR_FILED`. Each is `{ count, change }`, where `change` is this week's count minus last week's for the timestamp that defines that card (`createdAt`, `strDeadlineAt` or `strFiledAt`). Queue rows expose `strDeadlineAt`, `strFiledAt` and the member's `isComplianceHeld` so the case view can state whether the account is held.

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/audit.ts`, `apps/backend/src/config/env.ts`.
* **Depended on by:** `apps/backend/src/modules/escrow/escrow.service.ts`, `apps/backend/src/modules/topups/topup.service.ts`.

---

### 3.9 Module: Notifications (`apps/backend/src/modules/notifications/`)

* **Purpose:** Multi-channel notification fan-out engine. Dispatches in-app notifications, SMS alerts for critical financial/legal events, Telegram Bot messages, and browser Web Push for open and closed tabs.
* **SMS transports (`sms.client.ts`).**

#### SMS transport

`notifications/sms.client.ts` is the only place the platform talks to an SMS provider, and it is provider-selectable rather than SMSEthiopia-only. `getSmsConfig()` resolves one provider per send:

| Provider | Variables | Endpoint | Confirmation rule |
|---|---|---|---|
| SMSEthiopia | `SMS_ETHIOPIA_API_KEY` | `POST https://smsethiopia.com/api/sms/send`, `KEY` header, body `{msisdn, text}` | body `sent === true` |
| textbee | `TEXTBEE_API_KEY`, `TEXTBEE_GATEWAY_ID`, optional `TEXTBEE_BASE_URL` | `POST {base}/api/v1/gateway/send-sms`, `x-api-key`, body `{recipients, message, deviceId}` | body `data.success === true` |
| SMS Gate | `SMSGATE_USERNAME`, `SMSGATE_PASSWORD`, optional `SMSGATE_BASE_URL` | `POST {base}/messages`, Basic auth, body `{textMessage:{text}, phoneNumbers, ttl, priority:100}` | a non-empty array in which every entry is an object with a non-empty `id` (string or finite number) and an explicit non-empty `state` that is not `failed`, `rejected` or `error` |
| httpSMS | `HTTPSMS_API_KEY`, `HTTPSMS_FROM` | `POST https://api.httpsms.com/v1/messages/send`, `x-api-key`, body `{content, from, to}` | `status === "success"` |

Order is SMSEthiopia, textbee, SMS Gate, httpSMS; `SMS_PROVIDER` overrides it. An explicit `SMS_PROVIDER` whose credentials are incomplete fails closed with no provider instead of falling through to a different gateway the operator did not choose. Every provider is treated as unconfirmed unless its response body carries the specific acknowledgement above; an HTTP 2xx alone is never acceptance. The three phone-backed gateways exist because SMSEthiopia needs a paid account, and without a provider the phone-verification channel had no delivery path for a member with no linked Telegram chat. Numbers are normalised to `+251[79]XXXXXXXX` before any send — a malformed number is refused locally rather than counted as delivered. Every request is bounded by a 10 s timeout, and no provider key or message body is ever logged or returned. With no transport configured at all, `sendSms` returns `not_configured`, the start-up log names the missing variable, and phone verification answers `503` rather than claiming a code was sent.
* **Owns Models:** `Notification`, `PushSubscription`.

#### Critical Notification Types Matrix (Triggering SMS)
Defined in `notification.service.ts:CRITICAL_NOTIFICATION_TYPES`:
* `escrow-funded`
* `escrow-released`
* `dispute-raised`
* `dispute-resolved`
* `kyc-rejected`
* `withdrawal-held`

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/notifications` | Authenticated | List notifications for authenticated user |
| `POST` | `/api/v1/notifications/:id/read`| Authenticated | Mark notification as read |
| `POST` | `/api/v1/notifications/read-all`| Authenticated | Mark all notifications as read |
| `GET` | `/api/v1/notifications/push/config`| Authenticated | VAPID public key, whether push is configured, and this account's device count |
| `POST` | `/api/v1/notifications/push/subscribe`| Authenticated | Upsert a browser push subscription by endpoint |
| `DELETE` | `/api/v1/notifications/push/subscribe`| Authenticated | Delete one of the caller's endpoints |
| `POST` | `/api/v1/notifications/push/test`| Authenticated | Send a test push to every registered device |

**Web Push delivery (`push.service.ts`).** `web-push` sends the persisted `Notification` to every `PushSubscription` for the user. The type is mapped to a screen (`new-message` → `chat`, `proposal-*` → `proposals`, `escrow-*` / `topup-*` / payout → `wallet`, `job-*` → `jobs`, and so on) and the click URL is `FRONTEND_URL/#/<view>?<entityId>=…`. A `404`/`410` deletes the endpoint immediately; eight non-terminal failures retire it. `PUSH_REMINDER_COOLDOWN_MINUTES` (default 60) and `PUSH_REMINDER_MAX_COUNT` (default 2, `0` disables) control the one-per-user unread digest built by `queue/pushReminders.worker.ts`. VAPID keys are optional: with none, `isPushConfigured()` is false and the UI reports push as unavailable instead of asking for permission that can never be used.

**Email policy (`EMAIL_EXEMPT_NOTIFICATION_TYPES`).** Every event writes its in-app record, emits its socket frame and pushes; email is the one channel that is not automatic for every type. `new-message` is exempt because a chat turn used to produce one email per line — five lines, five letters, before the recipient had opened the app. Chat is covered instead by one batched reminder from `modules/chat/chatReminder.service.ts` (see §3.10). The staff queue alerts of `lib/staffAlerts.ts` are exempt for the same reason in reverse: they are about *other* members' money, they address a reviewer who works in the operations console, and the member they are about still gets their own receipt. `security-breach` is deliberately **not** exempt even though it is one of those staff keys: the same string is also the member-facing breach notice in `CRITICAL_NOTIFICATION_TYPES`, and the person whose account was breached is the one notice that cannot be left to whoever opens the app.

**Targeted admin messages.** `POST /api/v1/admin/users/:userId/message` enqueues the `admin-message` notification type for one member. The worker persists the in-app row first, then attempts the configured email, Telegram and Web Push channels independently; `admin-message` is not in the SMS-critical set, so it has no SMS leg. The route's `202` means the queue accepted the job; it does not assert that every external channel delivered. A job that is still queued when the account is closed is dropped, so it cannot recreate content after erasure. The audit trail deliberately keeps only actor/target attribution, subject, length and a keyed SHA-256 HMAC fingerprint — never the message body.

**Money receipts (`moneyNotices.ts`, `finance/moneyMovements.ts`, `finance/receiptNumber.ts`).** A money event has to do two things at once — reach the bell/socket loudly, and arrive as a receipt with the amount, the status and a number on it. `notifications/moneyNotices.ts` gives every producer one named notice (`notifyTopUpCredited`, `notifyTopUpRejected`, `notifyTopUpFailed`, `notifyTopUpSettled`, `notifyMilestoneFunded`, `notifyMilestoneReleased`, `notifyPayoutSettled`, `notifyPayoutFailed`, `notifyGigOrderEmitted`), so the queue payload always names the movement it is about instead of restating a sentence. `MONEY_RECEIPT_EVENTS` then maps each of those types to a receipt title and category, and `processNotification` renders the movement back through `finance/moneyMovements.ts` — the same resolver `GET /api/v1/escrow/wallet/receipt` serves — so the letter and the screen cannot describe the same money differently. `notifyMilestoneFunded` queues two events on purpose: `escrow-funded` (freelancer, "work can start") and `payment-debited` (client, "this left your wallet").

The receipt number is derived, never stored: `finance/receiptNumber.ts` renders `YK-<TU|EF|MR|PY|RF|TX>-<YYYYMMDD>-<last 8 alphanumerics of the ledger reference>`, where the date is the **Addis Ababa** (UTC+3, no DST, so a fixed offset is exact) business day of the movement rather than UTC's — a payment at 00:30 local time must not print yesterday's date. Because the number is a function of the movement, a re-render, a re-sent mail and a printed PDF agree, with no column and no migration. It replaces the invoice number the escrow-funding email used to compose inline (`INV-<timestamp>-<milestone tail>`), which no later screen could reproduce.

A wallet lists a journaled movement as `ledger-<entryId>` and an unjournaled one (a pending top-up, a failed payout) as `topup-<id>` / `payout-<id>`. `moneyMovements.walletMovementIdFor` looks the journal up rather than guessing, so the receipt's link opens that exact row; the fallback is the unjournaled id, and only when there is no posting yet. Ownership is checked on the row, not inferred from party membership: a client and a freelancer are both parties to one funded milestone, but only the client's wallet was debited for the lock and only the freelancer's was credited for the release — anyone else asking for that id gets `404 RECEIPT_NOT_FOUND`, so a receipt cannot be used to read a counterparty's amounts.

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/email/email.service.ts`, `apps/backend/src/modules/notifications/sms.client.ts`, `apps/backend/src/modules/notifications/telegram.client.ts`, `apps/backend/src/modules/notifications/push.service.ts`.
* **Depended on by:** `apps/backend/src/queue/notification.worker.ts`, `apps/backend/src/queue/pushReminders.worker.ts`, `apps/backend/src/modules/chat/chatReminder.service.ts`.

---

### 3.10 Module: Support Chat & Direct Messaging (`apps/backend/src/modules/chat/`)

* **Purpose:** Provides authenticated and guest customer support ticketing (`Conversation.type = SUPPORT`) with staff auto-assignment, as well as isolated 1-on-1 direct messaging (`Conversation.type = DIRECT`) protected by regex anti-circumvention filters (blocking off-platform phone numbers, Telegram handles, and external payment prompts). Private `DIRECT` member chats are strictly participant-only across `getConversationAccess`, WebSocket subscriptions (`lib/socket.ts`), `broadcastToStaff`, `listStaffConversations`, `slaSummary`, `getDashboardSummary().metrics.openSupportTickets`, and `getUserSummary().recentConversations`; staff claim/assign/status endpoints refuse `DIRECT` threads.
* **Owns Models:** `Conversation` (`ConversationType`: `SUPPORT | DIRECT`), `ConversationParticipant`, `ChatMessage`, `ChatEmailReminder`.

#### Attachment keys and counterparty identity

A chat attachment is served by `GET /api/v1/chat/attachments/:key(*)`. Express decodes the
route parameter once and the route uses that value as-is — it must not decode again, which
is what turned `%252e%252e%252f` into `../../../` and let any signed-in account read the
server's `.env`. The key is required to match the exact shape the uploader produces,
`chat-attachments/<2 hex>/<uuid>-<sanitised name>` (`lib/chatAttachmentKey.ts`), before both
the ownership lookup and the storage read. `getChatAttachmentStream` repeats the check and
keeps the local fallback contained under `uploads/chat-attachments`. A message whose stored
`attachmentUrl` points anywhere else is refused; `sendMessage` canonicalises the reference
before persisting it, so a traversal payload cannot be stored by any route.

`POST /api/v1/chat/direct` accepts a **recipient user id only**. It used to resolve email,
phone and UCID too, which made a signed-in member able to probe which addresses and numbers
have accounts; those lookups are gone and the UI asks for a User ID. User cards exchanged by
a conversation carry `id`, `role`, `displayName`, `firstName`, `lastName` and `avatarUrl`,
but no `email`; staff message lists add the sender's email only for support work.

#### Staff-initiated conversations from a case workspace

A support ticket normally begins with the member. A risk flag does not: the compliance
officer has to ask the member which payout account or phone number they used before deciding
whether to file an STR, dismiss the flag or lift the hold. Making the officer leave the case
for the Support Desk loses the flag, and asking them to open a ticket themselves would split
one exchange across two threads.

`POST /api/v1/chat/admin/conversations/message-user` therefore takes `{ userId, subject,
body, flagId? }` and does three things in order: finds the member's newest `SUPPORT`
conversation, reopens it (keeping whoever already owns it, adding the officer as a participant,
and assigning it to them only when nobody owns it; otherwise creating one with the member as
`creatorId` and both parties as participants), then sends the body through `sendMessage`.
That last detail is the design: `sendMessage` already owns participant repair, unread
cursors, the synchronous `chat:message` broadcast, the `new-message` notification job and the
first-response SLA stamp. A second write path would drift from all five. The companion
`GET /api/v1/chat/admin/users/:userId/thread` returns that thread and its messages even when
it is closed, so the officer reads what has already been said before adding to it — `listMessages`
still hides `STAFF_INTERNAL` notes from the member and shows them to staff.

Both routes mirror the rest of `/chat/admin` with `requireStaffRole("COMPLIANCE_OFFICER",
"ADMIN", "SUPPORT", "SUPER_ADMIN", "OPERATIONS_ADMIN", "COMPLIANCE_ADMIN")`, refuse an
`isGuestContact` identity (`400`/`404` rather than silently creating a ticket for a widget
visitor), are scoped to `type: "SUPPORT"` so they cannot reach a private `DIRECT` thread, and
write `STAFF_SUPPORT_MESSAGE_SENT` or `STAFF_SUPPORT_CONVERSATION_STARTED` to the audit log
with the member id, address and originating `flagId`. The Operations Console renders the
panel inside the expanded risk flag (`CaseMessagePanel`), with the evidence and the
conversation side by side.

#### API Surface
| Method | Path | Auth / Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/chat/conversations` | Authenticated | List all support conversations user participates in |
| `POST` | `/api/v1/chat/conversations` | Authenticated | Open new support ticket |
| `GET` | `/api/v1/chat/conversations/:id/messages` | Authenticated (Participant/Staff) | Get messages in support thread |
| `POST` | `/api/v1/chat/conversations/:id/messages` | Authenticated (Participant/Staff) | Send message in support thread |
| `POST` | `/api/v1/chat/upload` | Authenticated | Upload a chat attachment; returns the canonical attachment URL and key |
| `GET` | `/api/v1/chat/attachments/:key(*)` | Authenticated participant / staff | Stream an attachment after re-checking the canonical key shape and the message's conversation membership |
| `POST` | `/api/v1/chat/direct` | Authenticated | Start or fetch a 1-on-1 direct thread by `recipientId` (user id only) |
| `GET` | `/api/v1/chat/admin/users/:userId/thread` | Staff (`requireStaffRole`) | Newest `SUPPORT` thread and its visible messages for a case workspace (`conversation: null` if the member has never written) |
| `POST` | `/api/v1/chat/admin/conversations/message-user` | Staff (`requireStaffRole`) | Start or reopen a member's `SUPPORT` thread and send the staff message through `sendMessage` in one call |
| `GET` | `/api/v1/chat/admin/conversations` | Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | List all support conversations with load-balancing views |
| `PATCH` | `/api/v1/chat/admin/conversations/:id/status` | Staff (`COMPLIANCE_OFFICER` / `ADMIN`) | Close or reopen support ticket |
| `POST` | `/api/v1/chat/guest/conversations` | Public (Guest Session) | Allow unauthenticated users to open support tickets |
| `POST` | `/api/v1/chat/conversations/:id/assistant/suggest-replies` | Participant / Staff | YekisBot reply suggestions — grounded via §3.22 when `AI_PROVIDER` is configured, deterministic otherwise |
| `POST` | `/api/v1/chat/conversations/:id/assistant/summarize` | Participant / Staff | YekisBot thread digest, same fallback rule |
| `POST` | `/api/v1/chat/conversations/:id/assistant/extract-deal` | Participant / Staff | YekisBot draft milestone terms, same fallback rule |

#### Email reminders (`chatReminder.service.ts`)

Chat never emails one message at a time. A message writes its `Notification` (`new-message`) and pushes; `queue/chatReminder.worker.ts` runs every five minutes and sends **one** reminder email per member, covering every conversation they left unanswered.

* **Unanswered** means the newest public message (`ChatMessage.origin = INTERNAL` — a staff-internal note is never a message the client can answer, and its text never reaches a client inbox) was sent by somebody else and the participant's `lastReadAt` is older than it. Replying moves `lastReadAt`, so a member who answered is not reminded.
* **Waited long enough** is `CHAT_EMAIL_REMINDER_AFTER_MINUTES` (default 30; set 60 for the one-hour nudge).
* **Once per streak** is enforced by `ChatEmailReminder`, one row per `(conversationId, userId)`, recording the newest message the email covered. `CHAT_EMAIL_REMINDER_MAX_COUNT` (default 1; `0` disables chat email) caps follow-ups and `CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES` (default 180) spaces them. Reading the thread, or replying in it, deletes the row, so the next message starts a fresh streak.
* The email lists up to three conversations (sender, subject for support threads, a 140-character preview, and how long it has been waiting) and a single Open Messages button. Only conversations with activity in the last seven days are considered, and only `OPEN` ones: a closed ticket is not waiting for anyone.
* Reminders create no `Notification` row and no second push — the in-app badge and the immediate push already reported the message. A member with no address, or a seeded `@yekis.local` address, is skipped.

* **Depends on:** `apps/backend/src/lib/prisma.ts`, `apps/backend/src/lib/objectStore.ts`, `apps/backend/src/lib/email/email.service.ts`, `apps/backend/src/middleware/circumvention.middleware.ts`.
* **Depended on by:** Mounted at `/api/v1/chat`; `apps/backend/src/queue/chatReminder.worker.ts` runs the reminder scan.

---

### 3.11 Module: Profiles, Skills, Reviews, Portfolio & Featured Talent

* **Purpose:** Manages user discovery and reputation:
  * **Skills (`apps/backend/src/modules/skills/`):** Amharic/English localized skills taxonomy.
  * **Profiles (`apps/backend/src/modules/profiles/`):** Profile completeness scores, privacy visibility (`PUBLIC`, `PROPOSERS`, `PRIVATE`), and moderation reporting. `recalculateUserStats()` syncs `User.totalJobsCompleted` (contracts where every milestone is `RELEASED` plus completed `GigOrder`s) and `User.totalJobsPosted` whenever contracts/gigs complete or jobs are posted, and invalidates `featured:carousel`. Profile photos are uploaded to `POST /api/v1/users/me/avatar`, stored in `UserAvatar`, and referenced from `User.avatarUrl` by a short public URL (`/api/v1/users/avatars/<id>`) served with an immutable cache. The image bytes never enter `avatarUrl`: that column is `VARCHAR(500)` and is selected by chat, contract, gig and featured queries, so a base64 payload there would ride along on every one of those responses.
  * **Reviews (`apps/backend/src/modules/reviews/`):** Mutual double-blind contract reviews revealed after 14 days or mutual submission, plus one-sided revealed gig reviews (`GigReview`), with Bayesian sorting (`ratingBayesianScore`) and `featured:carousel` cache invalidation.
  * **Featured Talent (`apps/backend/src/modules/featured/`):** Cold-start carousel rotation algorithm balancing top-rated, recently verified, and staff-pinned talent, including recent revealed reviews per card and automatic Redis cache invalidation on rating or completion changes.
  * **Portfolio (`apps/backend/src/modules/portfolio/`):** Freelancer work showcase items.
* **Owns Models:** `Skill`, `UserSkill`, `Review`, `PortfolioItem`, `UserAvatar`, `ProfileStudio`, `ProfileStudioRevision`, `ProfileStudioMedia`, `FeaturedLog`, `ProfileReport`, `ProfileView`.
* **Profile Studio:** Members open `ProfileStudioPage` (`#/app/profile/studio`) from their own profile. The builder edits a bounded, validated, versioned draft (templates, accents, density, typography, cover, ordered sections with reviews always visible, and up to 20 portfolio projects with uploaded same-origin media). Draft changes autosave through optimistic `baseRevision` checks (`409 REVISION_CONFLICT` on stale writes) and publish freezes an immutable `ProfileStudioRevision` snapshot. The public `GET /api/v1/users/:userId/profile` exposes only the published snapshot (`profileStudio.isDefault` is true before the first publish); `PROPOSERS`/`PRIVATE` restricted views receive `profileStudio: null`. Studio media is served from `/api/v1/users/studio/media/<id>` with immutable caching and does not widen CSP. Staff with `profiles.moderate` can inspect the published snapshot at `GET /api/v1/staff/reports/:reportId/studio`; resolving a report as `RESOLVED_PROFILE_HIDDEN` sets `hiddenAt` (public falls back to the default frame) and `RESOLVED_NO_ACTION` restores it. The member's next publish clears the hold. PDPP export includes studio drafts/revisions/media metadata and erasure explicitly deletes all three tables and media bytes.
* **Profile report moderation queue:** `staff-profile.routes.ts` serves `GET /api/v1/staff/reports` (permission `profiles.moderate`) with server-side filters for `status` (`OPEN` opens `PENDING` + `UNDER_REVIEW`, `ALL`, or an exact status), `reason`, comma-separated `severity` (mapped from the `ReportReason` enum: `FAKE_IDENTITY` critical, `OFF_PLATFORM_CONTACT` high, `OFFENSIVE_CONTENT` medium, `MISLEADING_SKILLS`/`SPAM`/`OTHER` low), `search` (at least 2 characters across user display name/email/UCID by reporter or reported user, plus report details), `repeat=true` (reported users with more than one report), `escrow=true` (reported users with an active escrow milestone in `ESCROW_HELD`, `SUBMITTED_FOR_REVIEW`, `WORK_IN_PROGRESS` or `DISPUTED`), and `reportId` (returns that one report regardless of other filters). Rows include the derived `severity`, joined reporter/reported KYC and role, `priorReportsCount`, `priorWarningsCount`, `activeContractsCount`, `escrowExposureMinor`, `checks` and the resolved `history` (`RESOLVED_*` reports with reviewer, timestamp and notes). The response adds a queue-wide `stats` block computed over open reports independent of the active filters: `awaitingModeration`, `criticalHigh` and `repeatOffenders` `{ count, change }`, `escrowAtRisk` `{ amountMinor, changeMinor }` (each reported account's active milestone exposure counted once), and `computedAt`; each change is the current 7-day window minus the prior 7-day window. `PATCH /reports/:reportId` resolves the report and, for hide/ban, applies the Profile Studio hold or suspends non-staff accounts in the same transaction.

#### Portfolio visibility

Portfolio is part of the profile's public surface, so `GET /api/v1/users/:userId/portfolio`
applies the same rules as `GET /api/v1/users/:userId/profile`. `PRIVATE` answers `403` to
anonymous visitors and to members who are neither the owner nor staff. `PROPOSERS` returns
the items only to the owner, staff, or a signed-in member who has a contract with that user;
everyone else gets an empty list rather than the project names, descriptions and links. The
route is `optionalAuth` so an anonymous visitor can still read a `PUBLIC` portfolio, and
portfolio ownership writes remain behind `requireAuth`.

> For code-verified answers to recurring user questions on profile impact, client vs. freelancer setup, Featured Talent criteria, rating/review gaps, and unpersisted quick-view fields (such as engagement rate), see [docs/USER_FAQ.md](./USER_FAQ.md).

#### Double-Blind Review Mechanism
1. Client and freelancer can review each other only after contract completion (`isEligible: true`).
2. Reviews are created with `isBlind: true` and are hidden from the target user.
3. When both parties submit reviews, OR when 14 days elapse (processed by `reviewReveal.worker.ts`), reviews are set to `isBlind: false` and `revealedAt = now()`.
4. Bayesian rating is updated on the `User` model:
   $$R_{\text{bayesian}} = \frac{C \times m + \sum \text{ratings}}{C + n}$$
   where $m$ is platform prior mean (4.5), $C$ is prior weight (5), and $n$ is total review count.

---

### 3.12 Module: Telegram Bot (`apps/backend/src/modules/bot/`)

* **Purpose:** Implements the official Yekis Telegram Bot via the Grammy framework. Handles `/start` deep linking, user account linking, interactive scene wizards (browse jobs, proposal bidding, wallet balance check, KYC guide), and bot webhooks.
* **Owns:** Grammy bot instance, conversation scenes (`apps/backend/src/modules/bot/scenes/index.ts`).
* **Conversation scenes write real state:** the scenes are thin shells over the same services the SPA calls, and every one of them is reachable only for a signed-in member (`ctx.session.userId`). `propose` collects a cover letter (20–3000 characters, the `CreateProposalInput` bounds), an amount and a day count, then calls `submitProposal()` with `quotedAmount` in integer minor units and a single `milestoneBreakdown` item; `SelfBidError`, `DuplicateProposalError`, `ForbiddenRoleError` and `InvalidJobStateError` each get their own reply. `topup` asks the member for the amount they sent and the reference printed on their receipt and then calls `submitTopUp()`, which owns the duplicate-reference lock — the bot never quotes a destination number or an amount of its own. `dispute_raise` resolves the contract, refuses a non-party before collecting anything, and calls `raiseDispute()`, which atomically claims the milestone out of its disputable state and opens the negotiation window; the evidence photo is attached afterwards so a failed upload cannot cost the member the dispute. `withdraw` reads the KYC record and applies `requireKycVerified`'s rule in chat, then follows the SPA's order — amount, provider, the verified number on the account, `requestWithdrawalOtp()`, the code, and `withdrawFromWallet()` — so the bot adds no rule of its own and prints success only after the service returned; `devCode` is relayed only where `config/env.ts` allows disclosure. The web's withdrawal sits behind `requireFreshAuth(300)`, which requires a recent credential **and** a strong factor; Telegram's `from.id` is not an ownership proof and `STRONG_AUTH_METHODS` excludes it, so the bot supplies those two halves separately. `BotSession.ownerVerifiedAt` is stamped when the member proves ownership through something Telegram cannot fake — a `/start lk_…` link from a signed-in web session, or a verified `WITHDRAWAL` SMS code — and `withdraw` refuses to start unless that stamp is under 15 minutes old, refreshing it on success. This is not `requireFreshAuth` and is strictly weaker: the freshness half is only as strong as the SMS code that follows it, whose verification and single-use consumption live in `withdrawFromWallet()`. KYC photos, top-up receipts and dispute photos are downloaded with `getFile` plus an authenticated fetch (the Bot API serves nothing above 20 MB) and written to the object store under the same key layout as the web upload, so a reviewer's signed URL works identically. `apps/backend/tests/bot-scenes-real-services.unit.test.ts` drives the exported scene functions with fakes and asserts the service calls; `apps/backend/tests/bot-scenes-wired.unit.test.ts` cross-checks every `startScene()` name against the registered conversations and asserts locale parity.
* **Inline buttons either move the state or say why they could not:** `apps/backend/src/modules/bot/handlers/callbacks.ts` owns every `bot.callbackQuery(...)`. A handler that answers the callback query and then returns is indistinguishable, from the member's side, from one that succeeded: the spinner stops, the message stays, and nothing changed. `contract:mediate`, `dispute:escalate:evidence`, `dispute:escalate:arbitration`, `dispute:arbitrate:*` and `contract:dispute` all called `escalateToEvidence()` / `escalateToArbitration()` / `raiseDispute()` the way the SPA does, and `answerStageTransition()` maps `InvalidDisputeStageError`, `NotDisputePartyError` and `DisputeNotFoundError` to a reply the member can act on while rethrowing anything else, so a real fault is never disguised as a permissions problem. `contract:dispute` resolves the owning contract's first milestone by `createdAt` and replies `dispute_no_milestone` rather than throwing. `apps/backend/tests/bot-scenes-wired.unit.test.ts` enforces this: it parses each callback body, strips string literals, counts bracket depth in a single pool, and fails any handler with no outward effect (no service call, no `reply`, no `editMessageText`, no `startScene`) unless it matches a short allow-list, which a further test checks so it cannot outlive the handlers it excuses.
* **Webhook ingestion:** `POST /api/v1/telegram/webhook` authenticates Telegram's `X-Telegram-Bot-Api-Secret-Token` header with a constant-time comparison and fails closed when the secret is unset. Telegram authenticates the **header**, not the body, so the route parses JSON locally before handing the update to grammY's Express adapter. This route-local parser is required because the Telegram router is mounted before the application's global `express.json()` middleware; without it, `req.body` was `undefined`, every delivery failed with HTTP 500, and Telegram retried the update indefinitely while the bot remained silent.

#### Broadcast Center

Admins write announcements from the Operations Console (Administration → Telegram Bot → Broadcasts) and deliver them through the same grammY bot that serves members, the configured email transport and the configured SMS provider. Each broadcast chooses any combination of four destinations: direct Telegram messages to a resolved audience, one post in an allow-listed channel, an email to verified members who have not opted out, and an SMS to verified phone numbers that have not opted out.

* **Files:** `broadcast.message.ts` (audiences, HTML rendering, limits, 429 parsing — pure and unit-tested), `broadcast.email.ts` (email subject, signed unsubscribe token, inline-styled HTML/plain-text renderer — pure and unit-tested), `broadcast.sms.ts` (SMS subject-free renderer, visible-copy limit and domain-separated signed opt-out token — pure and unit-tested), `broadcast.presets.ts` (the selectable announcement templates), `broadcast.service.ts` (CRUD, audience counts, dispatch, per-recipient delivery), `broadcast.routes.ts` (`/api/v1/broadcasts`), `apps/backend/src/modules/notifications/sms.client.ts` (the configured SMS transports), `apps/backend/src/queue/broadcast.worker.ts` (the `telegram-broadcasts` queue worker), `apps/frontend/src/pages/ops/pages/BroadcastCenter.tsx` (composer, presets, preview, library, delivery log), `apps/frontend/src/UnsubscribePage.tsx` (public opt-out page).
* **Destinations:** `sendToUsers` (default true) gates the Telegram audience send. `channelTarget` is optional and must match `PUBLISHING_ALLOWED_CHANNELS` while `PUBLISHING_ENABLED=true`; `GET /broadcasts/channels` exposes that allow-list plus `emailConfigured`, `smsConfigured` and the selected `smsProvider` to the composer. `sendToEmail` gates the email audience and `emailSubject` is the inbox subject (falling back to the heading, then the internal name). `sendToSms` gates the plain-text SMS audience. At least one destination is required, and a channel-only broadcast may have zero reachable members. The channel post is tracked on the broadcast row (`channelStatus`, `channelMessageId`, `channelError`, `channelSentAt`) rather than in `TelegramBroadcastDelivery`, whose rows require a `userId`. Email rows live in `BroadcastEmailDelivery` and snapshot the address when the worker sends; SMS rows live in `BroadcastSmsDelivery` and snapshot the recipient and phone at queue time. Each destination carries its own counters/error/timestamp on the broadcast. Email is only offered when SMTP or the Brevo API is configured, and SMS only when one of the supported SMS providers has its complete credential set; the development fallback is never counted as delivery. `emailConfigured`, `smsConfigured` and `smsProvider` are **configuration facts, not live reachability probes**: configured credentials do not prove that a provider is currently reachable. Queueing refuses SMS when no provider is configured.
* **Audience resolution:** `audienceRoleWhere()` is the one audience clause (`role` for clients/freelancers, `staffRole: { not: null }` for staff, `cachedKycStatus: "VERIFIED"` for KYC). `audienceWhere()` adds `isSuspended: false`, `isGuestContact: false` and `telegramChatId: { not: null }`; `emailAudienceWhere()` adds `isSuspended: false`, `isGuestContact: false`, `emailVerified: true` and `emailBroadcastOptOutAt: null`; `smsAudienceWhere()` adds the same active/non-guest rules, `phoneVerifiedAt: { not: null }` and `smsBroadcastOptOutAt: null`. A member without a linked chat is unreachable by Telegram, an unverified address or phone may belong to somebody else, and a support-widget guest identity can never receive a member-facing destination. `emailBroadcastOptOutAt` and `smsBroadcastOptOutAt` are independent decisions: choosing one never changes the other. SMS recipients are not re-resolved from the live audience after queueing: `POST /:id/send` resolves the SMS audience once and persists one `PENDING` `BroadcastSmsDelivery` row per recipient (with the phone targeted at that moment) in the same transaction that moves the draft to `SENDING`. The worker claims those snapshot rows (`PENDING` to `SENDING`) before each provider call and re-checks the member's current verification, suspension, opt-out, audience eligibility and unchanged phone; a member who no longer qualifies is recorded as a final compliance skip, and a changed number is not silently replaced. Recovery uses only the durable snapshot, so a recipient who opted out after queueing cannot be replaced by a different live member.
* **Rendering:** the message is always sent with `parse_mode: "HTML"`, but only the platform writes markup: `<b>${escapeTelegramHtml(heading)}</b>` followed by the escaped body. Admin text containing `<`, `>` or `&` therefore cannot produce Telegram’s “can not parse entities” failure. The optional button is an inline URL keyboard built only when `linkUrl` parses as an http(s) URL.
* **Limits:** visible characters after entity parsing — 4,096 for Telegram text, 1,024 when an image makes the Telegram message a photo caption, and 1,600 for the visible SMS copy. `fitsTelegramLimits()` and `fitsSmsLimits()` are checked on save, queue and test against the destinations actually selected, so an over-long row cannot be queued and an SMS-only draft is not blocked by a Telegram caption limit.
* **Email rendering:** `renderBroadcastEmail()` builds a single-column, 580px, inline-styled HTML message plus a plain-text alternative. It escapes all admin copy, accepts an image and one button only when they parse as public http(s) URLs, and adds a signed unsubscribe link only on real sends (a test message says so instead). `broadcastUnsubscribeUrl()` returns the hash route `/#/unsubscribe?token=…` so the static SPA opens the public `UnsubscribePage` without a server route.
* **SMS rendering:** `renderBroadcastSms()` builds plain text with the optional heading, body and one labelled public link separated by blank lines; it never interprets markup. Real messages append `Stop SMS announcements:` and an SMS-scoped signed URL (`broadcastSmsUnsubscribeUrl()` → `/#/unsubscribe?scope=sms&token=…`). The HMAC is domain-separated from the email and lifecycle tokens, so one channel's link cannot make another channel's preference decision. The 1,600-character limit covers visible copy, not the appended opt-out line, and provider acceptance is the strongest delivery fact these providers expose (there is no handset delivery receipt in this model).
* **SMS test send:** `POST /broadcasts/:id/test` may target the signed-in administrator's verified, non-opted-out phone, but only when a provider is configured. The message identifies itself as a test by prefixing its first visible line with `[Test]` - whether that line is a heading or the body - and deliberately omits the opt-out token. `smsSent: true` means the provider accepted that test request; it is not a handset-delivery receipt. A mixed test succeeds if any selected destination succeeds and returns warnings for the others; if none succeeds, the route returns `BROADCAST_INVALID` with the reasons (or `TEST_RECIPIENT_NOT_LINKED` for the Telegram-only missing-chat case).
* **Presets:** `broadcast.presets.ts` exposes eight code-defined starters — new release, terms, privacy, fees, feature, maintenance, security and welcome — through `GET /broadcasts/presets`. Selecting one fills the name, heading, body, email subject, link, button label and audience; nothing is sent until the admin reviews and saves. Links are absolute URLs built from `FRONTEND_URL` so they work in Telegram and email alike.

| From | To | Trigger |
|---|---|---|
| (new) | `DRAFT` | `POST /broadcasts` (content validated) |
| `DRAFT` | `SENDING` | `POST /:id/send` - conditional `updateMany` claim; records `recipientCount`, `emailRecipientCount`, `smsRecipientCount`, `queuedAt` and `sentById`, and writes the `BroadcastSmsDelivery` recipient/phone snapshot in the same transaction. The worker refreshes the Telegram and email counts when it resolves those live audiences; `smsRecipientCount` stays the durable queue-time snapshot |
| `SENDING` | `SENT` | Every requested destination succeeded: all resolved Telegram and email recipients were accepted, the channel post was accepted, and every SMS recipient was accepted **by the configured provider** (not proven delivered to a handset) |
| `SENDING` | `PARTIAL` | At least one requested destination succeeded and at least one failed (for example Telegram delivered but email or SMS failed, or the channel post was refused) |
| `SENDING` | `FAILED` | No requested destination succeeded, including a channel-only post Telegram refused |
| `SENDING` | `CANCELLED` | `POST /:id/cancel` - one transaction moves the run to `CANCELLED`, closes unresolved SMS rows (`PENDING` as cancelled, `SENDING` as unconfirmed), updates SMS counters and writes `broadcast.cancel_requested` plus `broadcast.cancelled`; the worker only stops and never writes a second closing audit |

`DRAFT` is the only editable and sendable state. `SENDING`, `SENT`, `PARTIAL` and `CANCELLED` are read-only in the console; any of them can be duplicated into a fresh draft. Deleting is refused for `SENDING` (a run would lose its log), and for `SENT`/`PARTIAL` (the row is delivery evidence); `FAILED` and `CANCELLED` may be removed.

The worker processes Telegram recipients in batches of 20 with a one-second pause, email recipients in batches of 8 and SMS recipients in batches of 5, both with a 750 ms pause. It checks for cancellation before each batch and records one delivery row per recipient — creating `TelegramBroadcastDelivery` or `BroadcastEmailDelivery`, or advancing the queued `BroadcastSmsDelivery` row — each unique on `(broadcastId, userId)`, updating the matching counters per batch. A Telegram 429 is retried once after `parameters.retry_after` (clamped to 1–60 s); other failures are stored as a bounded one-line reason and counted. Before each SMS send, the worker re-reads the member so a new opt-out, suspension, audience mismatch, unverified phone or changed number cannot receive the queued message. A final compliance skip is stored as `FAILED` with a stable prefix, because the counters must still reconcile with the queue-time snapshot even when no provider call is made. If the provider is unavailable when the worker reaches the SMS leg, every snapshot recipient gets a failed evidence row. Recovery never re-resolves the live audience: it turns unresolved `PENDING`/`SENDING` snapshot rows into explicit unconfirmed `FAILED` rows, so terminal counters and the per-recipient log describe the same set. A BullMQ redelivery first closes any stale `SENDING` claim as unconfirmed and processes only untouched `PENDING` rows; a claimed or already-recorded recipient is never sent again. If Redis rejects the queue job, one transaction restores the run to `DRAFT` and deletes its `BroadcastSmsDelivery` snapshot, so a retry takes a fresh snapshot rather than inheriting a stale one. Photo sends fall back to a text send if Telegram cannot fetch the image, unless the failure was a 429. Retries never re-send an already-recorded recipient. When `channelTarget` is set, the worker posts the same rendered content once (no batching, one 429 retry) and records the outcome before finalising the status; a channel-only run skips the member batches and does not fail on an empty audience. `resolveBroadcastStatus()` combines every requested destination: `SENT` only when all succeeded, `PARTIAL` when at least one succeeded and one failed, `FAILED` when none did. An email-only or SMS-only run can therefore be `SENT`, `PARTIAL` or `FAILED` with no Telegram counts, and a run with no resolvable destination is failed rather than silently completed. A selected destination with zero eligible recipients is not a success: `resolveBroadcastStatus()` requires at least one accepted message per selected destination, and `lastError` states that no verified, subscribed address or phone matched the audience. A late worker completion cannot overwrite `CANCELLED`: the terminal write is conditional on the run still being `SENDING`.

`POST /:id/send` and `POST /:id/cancel` are behind `requireFreshAuth(600)`; the console translates `REAUTH_REQUIRED` / `STEP_UP_REQUIRED` into a “sign in again” explanation instead of a generic failure. Every transition is audited (`broadcast.created`, `broadcast.updated`, `broadcast.duplicated`, `broadcast.deleted`, `broadcast.queued`, `broadcast.completed`, `broadcast.partial`, `broadcast.failed`, `broadcast.cancel_requested`, `broadcast.cancelled`, `broadcast.test_sent`, `broadcast.test_failed`).

The in-bot `/broadcast` command and the `staff:broadcast` callback no longer open a dead scene: both check `bot.manage` and point staff at the console, where composing, previewing, testing and delivery history live.

---

### 3.13 Module: Gigs & Service Packages (`apps/backend/src/modules/gigs/`)

* **Purpose:** A second, Fiverr-shaped route to market: a freelancer publishes a **gig** with one to three **packages** (Basic / Standard / Premium), a client orders one, funds it from their wallet into escrow, receives a deliverable, may request revisions, and accepts.
* **Owns Models:** `Gig`, `GigPackage`, `GigOrder`, `GigReview` (plus `gigDispute.service.ts` for the dispute path).
* **Files:** `gig.service.ts`, `gig.routes.ts`, `gigDispute.service.ts`; auto-release lives in `apps/backend/src/queue/gigAutoRelease.worker.ts`.

#### Gig Lifecycle

| From | To | Actor | Code |
|---|---|---|---|
| (new) | `DRAFT` | Freelancer or BOTH | `createGig()` — `gig.service.ts:82` |
| any | `ACTIVE` | Staff holding `gigs.moderate` | `moderateGigStatus()` — `gig.service.ts:208` |
| any | `REJECTED` | Staff holding `gigs.moderate` (reason ≥ 10 chars) | same |
| any | `PAUSED` / `ARCHIVED` | The gig's owner | `setGigStatus()` — `gig.service.ts:327` |
| any | `PAUSED` / `REJECTED` / `ARCHIVED` | Staff via the admin route | `admin.routes.ts:131` |

There is **no transition graph** — these are *permission* rules, not state-machine rules. `setGigStatus()` re-checks the owner allow-list (`OWNER_SETTABLE_STATUS = ["PAUSED", "ARCHIVED"]`, `gig.service.ts:242`) in the service as well as the route, so the route's 400 cannot be bypassed by calling the service directly.

**Publication is a staff decision.** A gig is created `DRAFT` and only a staff member with `gigs.moderate` can make it `ACTIVE`. Search hard-codes `status: "ACTIVE"` on both the OpenSearch and the Postgres branch (`gig.service.ts:137-139`, `:158-160`), and `GigSearchQuery` has no `status` field — a draft gig is not reachable by id either: `getGigById()` returns 404 (not 403) for a non-ACTIVE gig to anyone who is not the owner or staff, because "confirming that a draft id exists is itself a disclosure" (`gig.service.ts:244-249`).

**The seller is told what was decided.** The moderation decision is recorded on the gig
row — `Gig.moderationNote` (why a listing was not approved) and `Gig.moderatedAt` (when
the decision was made), both nullable — and the seller is notified through the
notification queue (`gig-approved` / `gig-rejected`, with the reason in the message and
the `gigId` in the metadata, so the notification opens the seller's own gig). The seller
dashboard shows the reason on the gig card. Editing a rejected gig puts it back into the
review queue (`DRAFT`) and clears the note, so a seller can fix the listing and publish
it again instead of being stuck at `REJECTED` forever.

#### Packages

`GigPackageTier` is `BASIC | STANDARD | PREMIUM`. The tier is a **label** — no backend code branches on it. A gig carries **1 to 3** packages (`packages: z.array(GigPackageInput).min(1).max(3)`), at most one per tier (`@@unique([gigId, tier])`). Prices are `priceMinor` — integer ETB cents, never floats.

Packages are **immutable after creation** (`UpdateGigInput` omits `packages`), and `package.revisionsIncluded` / `deliveryDays` / `addOns` are written but never read. The revision cap actually enforced is the **gig-level** `Gig.maxRevisions`, read from the live row (`gig.service.ts:551`) — so lowering a gig's cap immediately affects orders already placed against it.

#### Order Lifecycle

`PENDING_PAYMENT` → `ESCROW_HELD` → (`WORK_IN_PROGRESS`) → `SUBMITTED_FOR_REVIEW` → `COMPLETED`, with `DISPUTED` as an alternative branch and `CANCELLED` on refund.

| Transition | Trigger | Notes |
|---|---|---|
| `PENDING_PAYMENT` | `createGigOrder()` — `gig.service.ts:358` | The gig must be `ACTIVE` and the client must not be the gig's owner |
| `ESCROW_HELD` | `fundGigOrderFromWallet()` — `gig.service.ts:394` | Wallet debit uses a conditional `updateMany` with a `gte` guard, so the database arbitrates a concurrent double-funding |
| `SUBMITTED_FOR_REVIEW` | `submitGigDelivery()` — `gig.service.ts:480` | Schedules the `gig-auto-release` BullMQ job at `now + AUTO_RELEASE_WINDOW_DAYS` (7) |
| `WORK_IN_PROGRESS` | `requestGigRevision()` — `gig.service.ts` | Conditional claim on `SUBMITTED_FOR_REVIEW`; cancels the auto-release job and increments `revisionsUsed`. A just-released order cannot be rewritten back to in-progress |
| `COMPLETED` | `acceptGigOrder()` — `gig.service.ts:587` | Conditional claim on `escrowState: "SUBMITTED_FOR_REVIEW"`; a loser of the race credits nobody |
| `COMPLETED` | `gigAutoRelease.worker.ts` — the timeout path | Same conditional-claim pattern |
| `DISPUTED` | `raiseGigDispute()` — `gigDispute.service.ts` | Conditional claim on the three disputable states inside the same transaction as the dispute row; cancels the auto-release job so a disputed order cannot auto-release |
| `COMPLETED` → review | `createGigReview()` — `gig.service.ts:646` | One review per order (`GigReview.orderId @unique`), created blind |

#### Reading an order back: the two order lists

An order used to be readable only by whoever kept the id from the `POST` that
created it — there was no screen that listed orders on either side of the
marketplace (UX-AUDIT section B, row 4: "No list endpoint for buyer or seller").
Two authenticated routes close that:

| Route | Service | Scope |
|---|---|---|
| `GET /api/v1/gigs/orders` | `listClientGigOrders()` | `where: { clientId: req.user.id }` — the caller's own purchases |
| `GET /api/v1/gigs/mine/orders` | `listFreelancerGigOrders()` | `where: { gig: { freelancerId: req.user.id } }` — orders on the caller's own gigs |

Both accept `status` (a `GigOrderStatus`) and `limit` (1–100, default 50), order
by `createdAt desc`, and return `{ items, total }` where `total` is the count
before `limit` is applied. Both lists (`GIG_ORDER_LIST_INCLUDE`) and
`GET /gigs/orders/:orderId` (`GIG_ORDER_DETAIL_INCLUDE`) return the same canonical
relations (`gig` with `freelancer` and `maxRevisions`, `client`, `package`,
`review`), so one receipt component renders a row or single-order deep link from
either party without losing buyer/seller context.
The scope is the whole security property here: a seller's list is filtered
through the gig's `freelancerId`, never through a caller-supplied id, so one
seller can never read another's order book.

On the frontend, **Services** (`view === "gigs"`) and **My orders**
(`view === "gig-orders"`, route `#/app/gigs/orders`) share a workspace tab bar
(`sh-workspace-tablist`) and command-palette entries, and `GigMarketplace` also
surfaces **My orders** directly in the main catalog header. `GigOrdersPage`
(`GigOrders.tsx`) supports switching between **"My purchases"** (`GET /gigs/orders`)
and (when `canWork` is enabled) **"Orders on my gigs"** (`GET /gigs/mine/orders`),
and its `OrderReceipt` exposes role-aware lifecycle actions: buyers can fund
`PENDING_PAYMENT` orders from wallet, accept delivered orders (`POST /gigs/orders/:orderId/accept`),
request revisions (`POST /gigs/orders/:orderId/revision` with a >= 5-char note),
or rate `COMPLETED` orders (`POST /gigs/orders/:orderId/review`); sellers can inspect
buyer details, message buyers, view requested revision notes, and submit deliverables
(`POST /gigs/orders/:orderId/submit`). On the seller dashboard (`GigSellerDashboard.tsx`
+ `SellerGigOrders.tsx`), live `Active Orders` and `Total Earnings` KPIs populate
directly from `GET /gigs/mine/orders`, and sellers can also submit deliverable URLs
inline from the **Orders** tab. `?orderId=` in the hash opens one receipt directly
for either buyer or seller, which is what the `gig-order-*` notifications link to
(`pushUrlFor()` maps them to `#/app/gigs/orders?orderId=...`).

The receipt is laid out as a document, not a dashboard card: brand header, receipt
meta, billed-to/provider parties, an order summary (package price, an
additional-charges line only when `totalChargeMinor` exceeds the package price,
and the charged total), a six-step progress rail, an order-details ledger and a
footer that states it is not a tax invoice. A buyer's total is labelled **Amount
due** while the order is `PENDING_PAYMENT` and **Charged from wallet** afterwards;
lifecycle controls sit outside the printable paper. **Print / Save PDF** renders a
body-level copy with `createPortal` + `flushSync` and prints only that copy, so the
workspace shell cannot paginate into blank sheets; Ctrl+P reuses the copy through
`beforeprint`/`afterprint`.

**Ordering is confirmed before it costs anything.** The marketplace's order
button used to call `createGigOrder` and then `fundGigOrder` on a single click,
debiting the wallet with nothing said first. It now opens a native `<dialog>`
(`BuyConfirmDialog`) that states the amount, the package, the seller, the
delivery window and the escrow behaviour, requires an explicit acknowledgement,
and — when `GET /wallet` shows the balance cannot cover the charge — names the
shortfall and disables the confirm button instead of letting the funding call
fail.

#### How Gigs Differ From Milestone Contracts — the important part

A gig order **reuses the escrow module's fee engine** (`calculateFees` from
`apps/backend/src/modules/escrow/fees.ts`) but **reimplements escrow handling
inline**. It does **not** call `placeEscrowHold()` — that helper is private to
the escrow module — and it does **not** call `releaseMilestoneFunds()`.

| Concern | Milestone contract | Gig order |
|---|---|---|
| Escrow hold | `placeEscrowHold()` — a conditional `updateMany` claim plus `totalSpentGrossMinor` accounting | An inline `tx.gigOrder.update` — **no conditional claim, no spend accounting** (`gig.service.ts:453-460`) |
| Release | `releaseMilestoneFunds()` — claims from `SUBMITTED_FOR_REVIEW \| DISPUTED`, refuses when an admin `EscrowHold` is active | Three separate implementations (`acceptGigOrder`, the auto-release worker, `resolveGigDispute`), each with its own conditional claim |
| Admin escrow hold | `EscrowHold` model + `escrow.freeze` permission | **None** — gigs have no `EscrowHold` |
| **Double-entry ledger** | `recordEscrowFundingLedger` / `recordMilestoneReleaseLedger` | **Never posted** — a gig order moves money without a journal |
| Platform earnings | `recordPlatformEarnings()` inside the release transaction | `recordGigPlatformEarnings()` **outside** it (`gig.service.ts:625`) |

The missing gig journal is the same class of defect as the known
partial-split finding (`docs/hardening/AUDIT_ADMIN_RBAC_GIGS_DISPUTES.md`,
finding **H3**). `PlatformFeeCredit` already carries a `gigOrderId` column, so
the schema anticipated it.

#### Gig Disputes

#### Frontend Afro-Tech Gig Marketplace (`GigMarketplace.tsx` & `GigMarketplace.css`)

The frontend discovery experience for gigs is built with the AFRO-TECH visual language:
- **Command Hero & Escrow Ribbon**: Afro-Tech technical eyebrow with live pulse indicator, Space Grotesk headline, and a 3-part trust strip highlighting 100% escrow protection, direct Ethiopian rails (Telebirr, CBE Birr, M-Pesa), and guaranteed turnarounds.
- **Interactive Category Rail**: Horizontal scrollable category chips with dedicated Lucide glyphs for all launch categories.
- **Search & Multi-Criteria Sorting**: Search with instant clear, live count indicator, and sorting by recommendation, rating, price (asc/desc), or fastest turnaround.
- **Afro-Tech Gig Cards**: Card architecture with geometric fallback cover banners, bare icon glyphs, zero-emoji typography, bold status indicators without background fills, `YekisAvatar` seller spotlight with verified freelancer badges, 2-line clamped titles, technical skill tags, and tabular ETB starting prices.
- **Two-Column Detail & Escrow Checkout**: Breadcrumb navigation, seller credibility card, service overview, checklist of buyer requirements, FAQ accordion, escrow security guarantee banner, and an interactive 3-tier package comparison matrix (Basic, Standard, Premium) with direct wallet-debited escrow checkout.
- **Strict Theme Parity**: Fully responsive layout matching light and dark themes with zero geometric shift.
- **Phone Layout Rules (`≤640px`)**: the cover scrim (`.afro-card-cover::after`) keeps the category and delivery labels legible on any photo; literal "·" separators (`.afro-meta-sep`, `.sh-meta-sep`) hide at phone width so a wrapped meta row never starts with a hanging dot; the package price row wraps rather than colliding with the tier name; and the service filter selects take a full row (`.sh-table-toolbar .sh-select`) instead of hugging a 220px intrinsic width.
- **Phone Shell Rules**: below 640px the bottom nav uses the short wallet label (`shortLabel`) so five items stay on one line, the topbar drops the language dropdown (the picker stays in Settings → General), KPI labels reserve two lines so figures share a baseline, and the registration role picker becomes two columns with the third option on its own row.

`Dispute` is polymorphic: exactly one of `contractId` or `gigOrderId` is set,
enforced by the DB constraint `Dispute_subject_check`. A gig dispute uses the
order's `clientId` and the **gig's** `freelancerId` as its parties, flips the
order to `DISPUTED`, and cancels the auto-release job. The flip is a conditional
`updateMany` over `ESCROW_HELD | WORK_IN_PROGRESS | SUBMITTED_FOR_REVIEW` in the
same transaction as the `Dispute.create`; a zero count means a release or
settlement already won, and the transaction rolls back.

Only stages 1 and 2 are reachable from the gig path — negotiation and
evidence. Mediation and arbitration are **not implemented for gigs**;
`resolveGigDispute()` jumps straight to `RESOLVED`. Settlement outcomes are
the shared `RELEASE_TO_FREELANCER | REFUND_TO_CLIENT | PARTIAL_SPLIT`, and the
client is refunded the **full** charge including the client fee.

#### Known Gaps (stated, not hidden)

- **No duplicate-order protection.** `createGigOrder()` has no idempotency key, no check for an existing open order on the same package, and no DB uniqueness on `GigOrder`. The same client can open unlimited orders for one package and fund each independently.
- **The gig dispute settlement is not transactional.** `resolveGigDispute()` commits the escrow claim before the wallet credit, unlike `acceptGigOrder()` which wraps both (finding **H2**).
- **Gig reviews reveal immediately.** Because gig orders only have a client-to-seller review (no counterparty review to wait for), `createGigReview()` reveals the `GigReview` immediately (`isBlind: false`, `revealedAt` set), updates `Gig.ratingAverage` / `Gig.ratingCount`, recalculates the seller's user rating (`recalculateUserRating()`), and invalidates `featured:carousel`; `reviewReveal.worker.ts` (`reviewReveal.handler.ts`) also reveals any legacy blind `GigReview` rows older than 14 days.
- `Gig.viewCount`, `Gig.autoAcceptOrders`, `GigOrder.deliverableHash` are stored and never read.
- Two tiers of gig dispute (`STAGE_3`, `STAGE_4`) exist in the plan but not in the code. (The order lists that were once listed here as missing — `GET /gigs/orders` and `GET /gigs/mine/orders` — are implemented; see "Reading an order back" above.)
- **No client-side gig dispute UI** — the endpoints exist, nothing calls them.

---

### 3.14 Module: Finance — Ledger, Chart of Accounts & Reconciliation (`apps/backend/src/modules/finance/`)

* **Purpose:** The double-entry accounting spine. Every movement of real money posts a balanced journal; a staff read-model reconciles provider state against internal state; monthly withholding reports are computed for ERA remittance.
* **Owns Models:** `LedgerAccount`, `LedgerJournal`, `LedgerEntry`.
* **Files:** `ledger.service.ts` (the engine), `finance.service.ts` (read models), `finance.routes.ts` (4 staff routes).

#### The Chart of Accounts

`CHART_OF_ACCOUNTS` (`ledger.service.ts:7-46`) — eight accounts, plus one generated account per user:

| Code | Name | Type |
|---|---|---|
| `1000-ASSET-TELEBIRR` | Telebirr Gateway Settlement Account | ASSET |
| `1010-ASSET-CBE` | Commercial Bank of Ethiopia Settlement Account | ASSET |
| `1020-ASSET-MPESA` | Safaricom M-Pesa Gateway Settlement Account *(accountant to confirm code and name)* | ASSET |
| `2000-LIABILITY-ESCROW` | Customer Milestone Escrow Pool | LIABILITY |
| `2050-LIABILITY-WITHHOLDING-ERA` | Withholding Tax Payable to ERA | LIABILITY |
| `2060-LIABILITY-VAT-PAYABLE` | Value Added Tax Payable | LIABILITY |
| `4000-REVENUE-PLATFORM-FEES` | Platform Marketplace Commission Revenue | REVENUE |
| `4010-REVENUE-DISBURSEMENT-FEES` | Withdrawal & Disbursement Fee Revenue | REVENUE |
| `2100-USER-{userId}` | User Wallet (generated per user) | LIABILITY |

`2060-LIABILITY-VAT-PAYABLE` is **declared and never used** — VAT is not accrued anywhere, and `PlatformOperatingAccount.accumulatedVatMinor`, `env.VAT_RATE` and `env.VAT_REGISTERED` are likewise never written or read.

`resolveSettlementAssetAccount(provider)` (`ledger.service.ts`) is exhaustive over the active rails (`TELEBIRR`, `CBE_BIRR`, `M_PESA`) and throws `UnsupportedSettlementProviderError` on any removed or unknown provider (including legacy `CHAPA`) rather than silently falling back to `1000-ASSET-TELEBIRR`.

#### The three pools

The Master Design's "three pool" model is a **read model** over three things, not three ledger accounts:

| Pool | Where it lives |
|---|---|
| **Escrow pool** | Ledger account `2000-LIABILITY-ESCROW`, and a derived figure computed from `Milestone.escrowState` (`finance.service.ts:33-41`) |
| **User wallet pool** | One `2100-USER-{userId}` ledger account per user, alongside `Wallet.balanceMinor` — two balances that can and do drift |
| **Platform operating pool** | The `PlatformOperatingAccount` singleton (`id = "singleton"`) plus the append-only `PlatformFeeCredit` log |

`PlatformOperatingAccount` and `PlatformFeeCredit` are **not** ledger accounts. They are a separate accumulator that runs in parallel to the double-entry ledger, so platform revenue exists in **two** ledgers at once: the `4000`/`4010` REVENUE accounts and the singleton accumulator. The fee-credit log is deliberately not FK-linked — `milestoneId` **or** `gigOrderId`, exactly one set — so it covers both release paths.

#### The zero-sum invariant

**In application code** (`postJournalEntry`, `ledger.service.ts:131-255`):

1. Idempotency short-circuit — an existing journal with the same `idempotencyKey` is returned, not re-posted.
2. Per-line validation — no negative amounts, no line with both a debit and a credit.
3. Journal balance — `totalDebits !== totalCredits` throws `UnbalancedJournalError`.
4. Zero-amount journals are rejected.
5. Sign convention from the **stored account type**: ASSET/EXPENSE use `debit − credit`; LIABILITY/EQUITY/REVENUE use `credit − debit`.
6. **One statement.** The lines are buffered and written with a single `tx.ledgerEntry.createMany()`.

**In the database** (two migrations):

- `20261009120000_ledger_and_payout_invariants` — row-local checks: `LedgerEntry_amounts_check` (no negatives, not both, not neither) and `LedgerAccount_balance_check`. The balance check is **deliberately not** a blanket `balanceMinor >= 0`: every real escrow liability is negative by design (81 of 272 accounts were negative in the dev database), so the constraint is scoped to the debit-normal types (`ASSET`, `EXPENSE`) where an overdraft is a bug.
- `20261013120000_ledger_journal_balance_guard` — the journal-level guard.

**Why a statement-level trigger, and not a row trigger** — two measured reasons, both in the migration header:

1. A non-deferred `FOR EACH ROW` trigger validates the running total after every line, so a correct posting (`debit 50`, `credit 50`) looks unbalanced after the first line and is rejected.
2. A `DEFERRABLE INITIALLY DEFERRED` constraint trigger fires correctly under `psql` and under `prisma.$transaction([...])`, but **never fires inside `prisma.$transaction(async tx => ...)`** — the interactive-transaction form the ledger actually uses — because the deferred check is never reached before COMMIT. A trigger that can be bypassed by choosing a different Prisma call style is not a guarantee.

Hence three `FOR EACH STATEMENT` triggers with transition relations (`NEW TABLE AS new_rows` / `OLD TABLE AS old_rows`), sharing one validator. **Caller-visible consequence:** the lines for one journal must be written in **one** statement. A correcting line appended in a second statement is rejected; corrections are new compensating journals.

#### The five journal-posting functions

| Function | `referenceType` | Idempotency key | Debit | Credit |
|---|---|---|---|---|
| `recordWalletTopUpLedger` | `WALLET_TOPUP` | `topup-{topUpId}` | `1000`/`1010` asset | `2100-USER-{userId}` |
| `recordEscrowFundingLedger` | `ESCROW_FUND` | `escrow-fund-{milestoneId}` | `2100-USER-{clientId}` | `2000` escrow pool (+ `4000` for a client add-on) |
| `recordMilestoneReleaseLedger` | `MILESTONE_RELEASE` | `escrow-release-{milestoneId}` | `2000` escrow pool | `2100-USER-{freelancerId}` (+ `4000`, `4010`, and `2050` when withholding is non-zero) |
| `recordDisputeRefundLedger` | `DISPUTE_REFUND` | `dispute-refund-{milestoneId}` | `2000` escrow pool | `2100-USER-{clientId}` |
| `recordWithdrawalDisbursementLedger` | `WITHDRAWAL_PAYOUT` | `payout-{payoutId}` | `2100-USER-{userId}` | `1000`/`1010` asset (+ `4010` for a fee) |

`2050-LIABILITY-WITHHOLDING-ERA` is the only account the release function can post to, and in practice it never does: statutory withholding is **hard-zero** at the fee engine (the 3%/30% block is commented out pending accountant sign-off), so the ERA report aggregates 0.

**Not every money movement has a journal.** The provider-webhook escrow-funding path posts none (only the wallet-funding path does), `settlePayout` FAILED re-credits the wallet with **no reversal journal**, and gig orders post none at all.

#### Reconciliation — three different things

| What | Where | What it does |
|---|---|---|
| `listReconciliation` & `getReconciliationSummary` | `admin/operational.service.ts` | Shared `classifyPaymentTransaction()` classifies `MATCHED` / `EXCEPTION` (`MISMATCH`, `PENDING_OVERDUE`, `FAILED`) per transaction using `PENDING_PAYMENT_STALE_HOURS` (default `24`) and counts each failing transaction once across Overview, Reports, Action Center, and `GET /api/v1/admin/reconciliation` |
| `getFinanceReconciliation` | `finance.service.ts:23-70` | A read model over `escrowHeldMinor`, `totalReleasedMinor`, `platformFeeAccumulatedMinor`, `withholdingAccumulatedMinor`. `GET /api/v1/finance/reconciliation` |
| `paymentReconcile.worker.ts` | `queue/` | A BullMQ sweep that polls the provider's status API for stuck `PENDING` transactions and replays them through the **same idempotent webhook handler** |

There is **no** worker that reconciles the double-entry ledger against provider balances.

#### Withholding remittance

`generateWithholdingRemittanceReport()` (`queue/withholdingRemittance.worker.ts:84`) aggregates `PlatformFeeCredit` for the prior EAT month — using an explicit 3-hour offset rather than the host timezone, because a UTC host silently produced UTC months while the comments all claimed EAT. It runs at 23:00 UTC on the 1st (02:00 EAT on the 2nd).

**The worker never files anything.** It computes what is owed to ERA; a human submits it and records the reference via `POST /api/v1/finance/withholding/:reportId/file`, which sets `filedAt`, `filedByStaffId` and `eraReferenceNumber`. ERA has no machine-readable API.

#### VAT threshold monitoring

`checkVatThresholdAfterRelease()` (`escrow/escrow.service.ts:699`) raises a `TransactionFlag` of type `VAT_THRESHOLD_REACHED` when cumulative platform fee revenue crosses `VAT_THRESHOLD_MINOR` (450,000 ETB), and notifies staff.

Two caveats worth stating: the alert fires **at most once, ever** (the dedupe is a global `findFirst` with no unique constraint), and it runs only on the non-composed release path — **the dispute-resolution release path never evaluates it**.

#### `auditLedgerIntegrity()`

`ledger.service.ts:528` compares total debits to total credits across the whole ledger and returns `{ isBalanced, totalEntries, totalDebitsMinor, totalCreditsMinor, discrepancyMinor }`. It is surfaced under `integrity` in `GET /api/v1/admin/ledger`.

**What it does not check**, despite its name: it does not group by journal, does not compare each account's cached `balanceMinor` against its own entries, does not compare `Wallet.balanceMinor` totals against the `2100-USER-*` balances, and — the important one — **a completely missing flow is invisible to it**, because a missing journal is perfectly balanced. Both `topups/topup.service.ts:642` and `admin/payoutAdmin.service.ts:58` say this in terms: a payout could be CONFIRMED with no ledger entry and `auditLedgerIntegrity` would not notice.

#### Finance Routes

| Method | Path | Guard |
|---|---|---|
| `GET` | `/api/v1/finance/reconciliation` | `requireAuth` + `requirePermission("reconciliation.view")` |
| `GET` | `/api/v1/finance/ledger/fees` | `requireAuth` + `requirePermission("ledger.view")` |
| `GET` | `/api/v1/finance/withholding` | `requireAuth` + `requirePermission("reports.view")` |
| `POST` | `/api/v1/finance/withholding/:reportId/file` | `requireAuth` + `requirePermission("reports.view")` + Zod body |

Ledger-reading also happens outside this module: `GET /api/v1/admin/ledger`, `/admin/ledger/journals`, `/admin/reconciliation`, `/admin/reports/summary`, `/admin/monitoring/health` (permission-gated), and `GET /api/v1/escrow/wallet/transactions` (the user's own movements), plus `GET /api/v1/escrow/wallet/receipt` for one of those movements (see §3.9 *Money receipts*).

---

### 3.15 Module: Payment Providers & Webhook Ingestion

* **Purpose:** The adapter layer between Yekis and the payment rails, plus the inbound webhook ingestion that turns a provider callback into a state change.
* **Files:** `providers/paymentProvider.interface.ts` (the contract every client implements), `providers/telebirr.client.ts`, `providers/cbe.client.ts`, `providers/mpesa.client.ts`, `providers/chapa.client.ts` (**deleted** — PAY-002), and `webhooks.routes.ts`.

#### Provider Status

| Provider | Status | Collection | Disbursement |
|---|---|---|---|
| **Telebirr** | **Live** | C2B Web Checkout with native Node RSA-PSS signing | B2C `initiateDisbursement()` — implemented and called by the withdrawal path (`telebirr.client.ts:449`) |
| **CBE Birr** | Stub | `cbe.client.ts` throws `PaymentProviderUnavailableError` | — |
| **M-Pesa** | Stub | `mpesa.client.ts` throws `PaymentProviderUnavailableError` | — |
| ~~Chapa~~ | **Removed** | No adapter, no webhook route. The `PaymentProvider` enum keeps `CHAPA` as an inert member — dropping a Postgres enum member means recreating the type and every column that uses it | — |

#### The Telebirr client

Four operations, all following the same pattern — obtain a **fabric token** (cached in Redis by `telebirr.token.ts`), POST with `Authorization: Bearer <token>`, and sign the request body with `SHA256WithRSA`:

| Operation | Purpose |
|---|---|
| `initiatePayment()` | C2B checkout — returns the redirect URL the client is sent to |
| `verifyWebhookSignature()` | Verifies the **body-embedded** RSA-PSS signature against Telebirr's public key |
| `queryPaymentStatus()` | Status API used by the reconciliation sweep for transactions stuck in `PENDING` |
| `initiateDisbursement()` | B2C payout to the freelancer's phone |
| `queryDisbursementStatus()` | Disbursement status; its doc comment states the status "must remain unknown; never fabricate payout confirmation" |

The webhook signature is **inside the JSON body** (`sign` field), not an HTTP header — which is why Telebirr needs a dedicated handler while CBE uses the generic one.

#### Webhook Ingestion

`webhooks.routes.ts` implements two handlers:

- **Generic** (`buildWebhookHandler(provider, signatureHeaderName)`) — reads a signature from an **HTTP header**, verifies it, then delegates. CBE uses this with header `x-cbe-signature`.
- **Telebirr-specific** — extracts the signature from the **body** and verifies it with RSA-PSS.

Both reject an invalid signature with a logged warning before any state change.

Two further guards apply to the Telebirr handler: the webhook is **idempotent** (a replayed callback does not double-apply the state transition), and the callback is **bound to the transaction** it created, so a forged payload cannot credit a milestone that was never paid for.

> **Mounting order matters.** The payment webhook routers are mounted **before** `express.json()` in `app.ts`, because they must parse the raw body themselves to verify a signature over the exact bytes the provider sent. Re-serialising the JSON to verify a signature can differ byte-for-byte from what was signed, and silently break verification. The Telegram router is mounted there as well, but it does not need raw bytes: Telegram's secret token is carried in a header, and the webhook route installs its own JSON parser before passing the parsed update to grammY.

---

### 3.16 Module: Admin, RBAC & the Ops Console (`apps/backend/src/modules/admin/`)

* **Purpose:** The staff surface. Read models over people, contracts and money, plus the privileged write actions (targeted member messaging, compliant account closure, escrow release/hold, payout settlement, staff role assignment, gig moderation, breach incident opening).
* **Files:** `admin.routes.ts` (**35 route registrations: 21 GET, 13 POST, 1 DELETE**), `permissions.ts` (the RBAC model), `userActions.service.ts` (targeted message and account-closure workflows), `forceKycRereview.service.ts` (durable re-review marker, transactional notice and email-outcome audit), `usersContracts.service.ts`, `financeAdmin.service.ts`, `operational.service.ts`, `payoutAdmin.service.ts`.
* **Mounted:** `/api/v1/admin`, with `requireAuth` applied to the whole router.

#### The Permission Model

`PERMISSIONS` (`permissions.ts`) is the canonical list of **32** `domain.action` keys, with a documented action ladder: **VIEW < CREATE < EDIT < APPROVE < EXECUTE < MANAGE**.

| Area | Permission keys |
|---|---|
| Dashboard | `dashboard.view` |
| Users | `users.view`, `users.suspend`, `users.message`, `users.delete` |
| Profile, gig and platform curation | `profiles.moderate`, `gigs.moderate`, `featured.manage`, `bot.manage` |
| Identity and compliance | `kyc.review`, `topups.review`, `tms.review`, `incidents.manage` |
| Support and disputes | `support.handle`, `disputes.view`, `disputes.mediate`, `disputes.resolve` |
| Contracts, escrow and payments | `contracts.view`, `escrow.view`, `escrow.freeze`, `escrow.release`, `payments.view`, `payouts.view`, `payouts.settle` |
| Accounting, reporting and evidence | `ledger.view`, `reconciliation.view`, `reports.view`, `receipts.view`, `monitoring.view`, `audit.view` |
| Staff and platform administration | `admins.manage`, `settings.manage` |

`requirePermission(key)` **re-reads `staffRole` from the database on every request** and never trusts the JWT claim, which can be stale after a role change. Failure is `403 {"error":"PERMISSION_DENIED","required":"<key>"}`. It is enforced across `/admin/*` as well as KYC (`kyc.review`), TMS (`tms.review`), wallet top-ups (`topups.review`), finance (`reconciliation.view`, `ledger.view`, `reports.view`), staff profile reports (`profiles.moderate`, widened so `RESOLVED_PROFILE_BANNED` atomically suspends non-staff reported accounts, increments `sessionVersion` to revoke refresh tokens, and refuses staff targets with `403 CANNOT_SUSPEND_STAFF`), featured talent (`featured.manage`), and Telegram bot management (`bot.manage`).

`requireStaffRole(...roles)` is reserved for support chat administration (`/chat/admin/*`, accepting `COMPLIANCE_OFFICER`, `ADMIN`, `SUPPORT`, `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `COMPLIANCE_ADMIN`). It also re-reads from the database and treats `ADMIN` and `SUPER_ADMIN` as full-access exceptions.

The eight roles and what they hold:

| Role | Permissions |
|---|---|
| `SUPER_ADMIN` | all 32 |
| `ADMIN` | all 32 (legacy full-access) |
| `OPERATIONS_ADMIN` | `dashboard.view`, `users.view`, `users.suspend`, `users.message`, `contracts.view`, `escrow.view`, `payments.view`, `payouts.view`, `payouts.settle`, `disputes.view`, `support.handle`, `monitoring.view`, `receipts.view` |
| `FINANCE_ADMIN` | `dashboard.view`, `users.view`, `payments.view`, `escrow.view`, `payouts.view`, `payouts.settle`, `ledger.view`, `reconciliation.view`, `reports.view`, `receipts.view`, `audit.view` |
| `DISPUTE_MEDIATOR` | `dashboard.view`, `users.view`, `contracts.view`, `disputes.view`, `disputes.mediate`, `disputes.resolve` |
| `COMPLIANCE_ADMIN` | `dashboard.view`, `users.view`, `users.message`, `kyc.review`, `tms.review`, `support.handle`, `disputes.view`, `disputes.mediate`, `monitoring.view`, `audit.view`, `topups.review`, `profiles.moderate`, `incidents.manage` |
| `COMPLIANCE_OFFICER` | identical to `COMPLIANCE_ADMIN` (legacy) |
| `SUPPORT` | `dashboard.view`, `users.view`, `users.message`, `support.handle` |

The seven platform-administration keys held only by `SUPER_ADMIN`/`ADMIN` are `users.delete`, `featured.manage`, `bot.manage`, `escrow.freeze`, `escrow.release`, `admins.manage` and `settings.manage`. `gigs.moderate` is also assigned only to those two roles, so the matrix has eight keys with no departmental-role grant; the seven-key list above is the high-impact administration set. In particular **only `SUPER_ADMIN`/`ADMIN` can close an account, release or hold escrow, moderate gigs, curate featured talent, publish bot broadcasts, administer staff, or change platform settings**.

> The code comment at `permissions.ts:123-124` says financial release approval "stays with OPERATIONS_ADMIN/SUPER_ADMIN in later phases" — that is **aspirational**. Today `OPERATIONS_ADMIN` holds `payouts.settle` but cannot release escrow and has no `kyc.review`.

#### Step-Up Authentication

**Thirteen** admin routes additionally require `requireFreshAuth(300)`: gig moderation; escrow release, hold and unhold; user suspend and unsuspend; force KYC re-review; targeted member message; compliant account deletion; staff role assignment; staff status change; payout settlement; and opening a breach incident.

`requireFreshAuth` returns `401 REAUTH_REQUIRED` when the credential's `auth_time` is missing or older than 300 seconds, and `403 STEP_UP_REQUIRED` when the credential is recent but not "strong" — a Telegram or OAuth session is not sufficient for a step-up, only a password session is. `POST /api/v1/auth/reauth` shares the `loginLimiter` IP rate limiter, verifies the current password, records `USER_REAUTHENTICATED` or `USER_REAUTH_FAILED` audit events, and issues fresh `auth_time` / `amr: ["pwd"]` tokens without clearing active console session state.

#### The privileged actions

| Action | Permission | Writes |
|---|---|---|
| Force-release escrow | `escrow.release` | `releaseMilestoneFunds()` → milestone `RELEASED`, wallet credited net, platform earnings + ledger journals; then audit `ADMIN_ESCROW_RELEASED` with `previousState`/`newState` |
| Freeze / unfreeze escrow | `escrow.freeze` | An `EscrowHold` row (one active hold per milestone, 409 on a second); audit `ADMIN_ESCROW_HELD` / `ADMIN_ESCROW_UNHELD` |
| Settle a payout | `payouts.settle` | A conditional claim `PENDING/PROCESSING → CONFIRMED` **plus** the disbursement journal in the same transaction; `FAILED` re-credits the wallet in the same transaction. Audit `PAYOUT_SETTLED` / `PAYOUT_FAILED` |
| Change a staff role | `admins.manage` | Updates `staffRole`, **bumps `sessionVersion`** so live sessions are revoked, audit `STAFF_ROLE_CHANGED`. 409 on a self-change or demoting the last full-access admin |
| Suspend a staff account | `admins.manage` | A `Serializable` transaction with `SELECT … FOR UPDATE` guarding the last-admin case; audit `STAFF_SUSPENDED` |
| Suspend a user | `users.suspend` | 403 `CANNOT_SUSPEND_STAFF` if the target has any staff role; audit `USER_SUSPENDED` |
| Force KYC re-review | `kyc.review` | Commits `periodicReviewPending=true`, `nextReviewDueAt=now` and the `KYC_FORCED_REREVIEW` request audit in one transaction; then attempts the transactional account notice and audits `KYC_FORCED_REREVIEW_EMAIL_SENT`, `_FAILED` or `_NOT_ATTEMPTED` with a stable `reasonCode` |
| Message one member | `users.message` | Writes `ADMIN_MESSAGE_REQUESTED`, queues `admin-message`, then writes `ADMIN_MESSAGE_SENT`; the audit trail records the actor, target, subject, length and a keyed SHA-256 HMAC fingerprint but not the body |
| Close and erase one member account | `users.delete` | Writes `ADMIN_USER_DELETION_REQUESTED`; on refusal writes `ADMIN_USER_DELETION_BLOCKED`; on a failed attempt writes `ADMIN_USER_DELETION_FAILED`; on success runs `privacy.service.ts`, which commits `PRIVACY_DATA_ERASED` with the account transition, then writes `ADMIN_USER_DELETED` |
| Moderate a gig | `gigs.moderate` | Status change, audit `GIG_STATUS_CHANGED`, and a search re-index |
| Open a breach incident | `incidents.manage` | `triggerBreachAlert()` — see §4.2 |

#### Forced KYC re-review and the member notice

`POST /api/v1/admin/users/:userId/force-kyc-rereview` requires `kyc.review` and fresh strong authentication. `forceKycRereview.service.ts` commits `KycRecord.periodicReviewPending=true`, `nextReviewDueAt=now` and the `KYC_FORCED_REREVIEW` request audit with the staff actor and target in **one transaction** before any notification work begins. If that audit cannot be written, the marker rolls back and no email is attempted; once the transaction commits, the administrative decision is durable.

The notice is transactional, not an announcement. Only an account whose `emailVerifiedAt` is non-null, with a non-empty and non-erased address, is attempted; broadcast opt-out is deliberately ignored because the member is being asked to act on their own verification. The service re-reads the recipient immediately before the transport call and calls `sendKycRereviewEmail()`. It returns `{ kycRecordId, periodicReviewPending, nextReviewDueAt, email: { attempted, delivered, error, reasonCode } }`, where `reasonCode` is one of `TRANSPORT_ACCEPTED`, `TRANSPORT_FAILED`, `TRANSPORT_ERROR`, `RECIPIENT_READ_FAILED`, `RECIPIENT_NOT_FOUND`, `EMAIL_MISSING`, `EMAIL_ERASED` or `EMAIL_NOT_VERIFIED`.

An attempted success is audited as `KYC_FORCED_REREVIEW_EMAIL_SENT`; an attempted transport refusal or exception is audited as `KYC_FORCED_REREVIEW_EMAIL_FAILED`. An ineligible recipient is not an attempted delivery: it is audited as `KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED`, with `error: null`, the stable `reasonCode` and an explanatory `reason`. Outcome-audit writes are best-effort after the committed request transaction; an audit outage only logs and never undoes or changes the re-review response. A notice failure never rolls back the saved re-review. `email.delivered: true` is the mail service's success flag, not an inbox receipt: with SMTP/Brevo configured it means the transport accepted the request, while the development-only no-transport fallback is a mock success that explicitly did not send mail. No live delivery is claimed by the implementation contract itself.

#### Targeted member messaging

`POST /api/v1/admin/users/:userId/message` is a one-recipient communication action, not a broadcast. It requires `requireFreshAuth(300)` and `users.message`; the key is held by `SUPER_ADMIN`, legacy `ADMIN`, `OPERATIONS_ADMIN`, `COMPLIANCE_ADMIN`, legacy `COMPLIANCE_OFFICER` and `SUPPORT`. Its strict body is `{ subject?: string, message: string }`, with the subject trimmed to at most 120 characters and the message trimmed to 1–4000 characters.

The route returns `202` only after `notificationQueue.add("admin-message", …)` accepts the job. The notification worker persists the in-app `Notification` first, then independently attempts the configured email, Telegram and Web Push channels; `admin-message` is not in the SMS-critical set, so it has no SMS leg. Queue acceptance is therefore not a claim that every external transport delivered the notice. A job that is still queued when the account is closed is **dropped** by the worker: it does not recreate an inbox row and cannot deliver the old body after erasure.

`ADMIN_MESSAGE_REQUESTED` is durable before queueing and `ADMIN_MESSAGE_SENT` follows queue acceptance; both attribute the staff actor and target and record the subject, trimmed body length, delivery channel and a **keyed** SHA-256 HMAC fingerprint of the delivered content. The body itself is not copied into the long-lived audit trail, and the fingerprint is not a plain digest — a plain SHA-256 of a short, template-shaped message can be reversed by dictionary enumeration during the ten-year audit retention, so the fingerprint is computed with the server secret and a domain-separation prefix.

#### Compliant account closure and erasure

`DELETE /api/v1/admin/users/:userId` requires `requireFreshAuth(300)`, `users.delete` and a strict, trimmed 20–1000-character reason. `users.delete` is held only by `SUPER_ADMIN` and legacy `ADMIN`. Staff targets are refused (`403 CANNOT_DELETE_STAFF`) because their access and role history belong in **Staff & Roles**.

The preflight calls the same `findErasureBlockers()` used by a member-initiated request. A live wallet balance, pending payout, pending top-up, active contract, open dispute or non-terminal gig order produces a structured `409 ERASURE_BLOCKED` response and `ADMIN_USER_DELETION_BLOCKED` audit event without mutating the account. Gig orders in `PENDING_PAYMENT`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW` or `DISPUTED` are `ACTIVE_GIG_ORDER` blockers for both member and admin audiences: the order must be completed or cancelled so a counterparty is not left with an undeliverable obligation.

A successful `200` response closes the account and reports the retained categories. This is compliant pseudonymisation, not physical deletion of the `User` row: credentials and auth artefacts are destroyed, personal content is erased, sessions are revoked, the account is suspended/private and its email becomes a non-routable `@erased.invalid` placeholder. Legal identity evidence, KYC records/documents, wallet and payment records, the double-entry ledger, audit/traffic-monitoring records, consent history, contracts, milestones, disputes/evidence, moderation records and reviews written about the user remain usable for their legal purposes. The retained-category list also explicitly includes **gig-order transactions, settlement status and deliverable hashes**. The exact retained-field list still requires counsel sign-off.

Gig records follow the same boundary. Completed or cancelled `GigOrder` rows retain their transaction, settlement-status and deliverable-hash evidence, but the personal free-text/delivery fields `requirementsAnswer`, `deliverableUrl` and `revisionRequestNote` are cleared. A `Gig` that has orders is scrubbed and archived rather than deleted; a gig with no orders is deleted as pure catalogue data.

The audit sequence is `ADMIN_USER_DELETION_REQUESTED` before the first mutation, `ADMIN_USER_DELETION_BLOCKED` on a refusal (including a staff target), `ADMIN_USER_DELETION_FAILED` on an attempt that did not complete, `PRIVACY_DATA_ERASED` on success and `ADMIN_USER_DELETED` with the retained categories. Every row attributes the administrator actor and target and carries the mandatory reason. `GET /api/v1/admin/users/:userId` exposes that reason in recent activity only to a caller with `audit.view`.

**The erasure body is a sequence, not one transaction.** Object-store deletes are network calls that must not be held open across a database transaction, so the rows are scrubbed in scoped operations. Two consequences are load-bearing:

- **Storage failure withholds the closure.** Every uploaded byte must be gone from both the object-store bucket and its local-disk fallback before anything is scrubbed. If a copy cannot be deleted, the erasure raises `ERASURE_STORAGE_FAILED`, writes `ADMIN_USER_DELETION_FAILED` and leaves the account and the personal rows untouched, so the cleanup can be retried. A successful closure is never reported while a CV, chat upload or proposal attachment is still readable.
- **The final transition is atomic and re-checked.** Immediately before the account is closed, one serializable transaction re-reads the target and the acting administrator, re-runs the blocker check, updates the account and writes the mandatory `PRIVACY_DATA_ERASED` row together. A target promoted to staff, an account closed by another request, or an administrator who was demoted or suspended mid-operation fails with `ERASURE_STATE_CHANGED` instead of completing the action. Because the audit row and the account transition share the transaction, a successful closure always has durable completion evidence.

After the account is closed, one `account-erased` notice is queued **best-effort**. Email is exempt because the login address is already the non-routable `@erased.invalid` placeholder, and the Telegram identifiers and push subscriptions have already been erased, so the practical reach is the in-app notice plus SMS to the retained phone when a provider is configured. A queue failure does not reverse the completed erasure.

#### Audit Log Surface

`GET /api/v1/admin/audit-logs` (`admin.routes.ts:269`), permission `audit.view`, paginated (default 25, max 100). It supports the server-side filters `eventType`, `entityType`, `entityId`, `userId`, `q`, `from` and `to`. `q` matches `eventType`, `entityType`, `entityId`, `action`, `actorRole`, `userId` or `ipAddress`; `from` and `to` filter `createdAt` by inclusive ISO-date bounds. The console's search box is debounced and sent to the server, so matching and paging are server-side; the API supports date bounds, although the console does not currently expose date-range controls.

The second audit surface is `GET /api/v1/admin/incidents/breaches`, which reads `SECURITY_BREACH_OPENED` rows out of the same table.

---

### 3.17 Module: Privacy & Data-Subject Rights (`apps/backend/src/modules/privacy/`)

* **Purpose:** PDPP No. 1321/2024 access, portability and erasure. One module so the export and the erasure agree on what "personal data" means — if they drifted apart, the export would quietly under-report what the platform keeps.
* **Files:** `privacy.service.ts` (the implementation). The routes live in `profiles.routes.ts` so the existing documented export route keeps working.
* **Routes:** `GET /api/v1/users/me/export`, `GET /api/v1/users/me/erasure/blockers`, `POST /api/v1/users/me/erasure`, plus the staff-only `DELETE /api/v1/admin/users/:userId` (permission `users.delete`, fresh strong auth) which reuses the same erasure service with explicit administrator attribution.

#### Access and Portability

`GET /api/v1/users/me/export` returns every category the platform holds, grouped: `account`, `profile`, `verification`, `financials`, `marketplaceActivity`, `communications` (consents, notifications, support conversations, DMs, broadcast email/SMS delivery evidence), and `compliance`. The profile block also states the email and SMS broadcast opt-out choices explicitly, including the timestamp of an SMS opt-out.

The verification block reads the authoritative **`KycRecord`**, not `User.cachedKycStatus`. The cache defaults to `PENDING` and previously shadowed the real status, so a verified user read as unverified.

#### Erasure

Erasure is **not** "delete the user row". A `User` row is the foreign key that almost everything hangs off, and the financial and AML records must survive for ten years. So erasure:

- **Destroys**: the name, display name, bio, avatar and avatar CDN URLs, the email (replaced by a non-routable placeholder), the password (randomised), the OAuth and Telegram identifiers, the chat and DM bodies, the portfolio, the skills, the marketplace copy on jobs / proposals / gigs / reviews / counter-offers, the notification preferences, the email/SMS broadcast opt-out choices, the phone verification stamp (`phoneVerifiedAt`), the per-recipient Telegram, broadcast email and SMS delivery evidence, the notifications, the analytics (profile views and featured-placement logs), and the chat attachments **from the object store including its local-disk fallback** — nulling the database row does not destroy the bytes. In completed/cancelled gig orders it clears the personal free-text/delivery fields `requirementsAnswer`, `deliverableUrl` and `revisionRequestNote` while retaining the order's transaction, settlement-status and deliverable-hash evidence; a gig with orders is scrubbed and archived, while an order-free gig is deleted. Profile Studio data is removed explicitly too: the draft row, every immutable `ProfileStudioRevision`, and every `ProfileStudioMedia` image byte row are deleted, and the erasure result reports `profileStudioDeleted`, `profileStudioRevisionsDeleted` and `profileStudioMediaDeleted` counts.
- **Retains**: the UCID, date of birth, Fayda biometric id, phone, the KYC record and documents, the wallet and its transactions, the ledger, the audit log, the transaction flags, the consent history, the contracts / milestones / disputes / evidence, **gig-order transactions, settlement status and deliverable hashes**, the moderation records, and the reviews written *about* the user by other people.
- **Closes the account**: suspended, sessions revoked, credentials invalidated, profile private. The `User` row remains as the join key for retained legal records.

**Consent is revoked, never deleted.** Marketing and analytics get a new `granted: false` `ConsentRecord` row — the history of what was agreed to is itself the evidence.

**Erasure is refused while money or a live obligation is in flight.** A non-zero wallet balance, pending payout, pending top-up, active contract, open dispute or non-terminal gig order each produce a specific `409 ERASURE_BLOCKED` blocker. Gig orders in `PENDING_PAYMENT`, `ESCROW_HELD`, `WORK_IN_PROGRESS`, `SUBMITTED_FOR_REVIEW` or `DISPUTED` use the `ACTIVE_GIG_ORDER` code for both member and admin audiences and must be completed or cancelled before closure; otherwise the counterparty could be left with an undeliverable obligation.

**Erasure fails closed when the bytes cannot be deleted.** Every attachment copy — chat uploads (including files a staff member attached to the member's own support conversation) and proposal attachments — must be gone from both the object-store bucket and its local-disk fallback before any personal row is scrubbed. A copy that cannot be deleted, or a reference that cannot be resolved to a storage key, raises `ERASURE_STORAGE_FAILED`; the account stays open and the rows stay intact so the cleanup can be retried. The final account transition and the mandatory `PRIVACY_DATA_ERASED` audit row then commit together in one serializable transaction that re-checks the target, the acting administrator and the live obligations. That transaction also clears `phoneVerifiedAt` (the retained `phone` is an AML join key, not a live broadcast destination) and re-deletes any Telegram, broadcast-email or SMS delivery row a concurrent worker wrote after the cleanup phase, so a closed account cannot become SMS-eligible again and late delivery evidence does not survive the closure.

The exact retained-field list is still **pending counsel sign-off** (`docs/COMPLIANCE_BLOCKERS.md` #8). The split implemented here follows the Roadmap's wording and deliberately retains rather more than less: an over-retention is a complaint, an under-retention is a regulatory breach.

---

### 3.18 Module: Search & OpenSearch Integration (`apps/backend/src/modules/search/`)

* **Purpose:** Full-text search over gigs and jobs, with a Postgres fallback so that search never hard-fails because the cluster is down.
* **Files:** `searchIndex.service.ts` — one file, no routes, no controller.

#### The integration

Deliberately dependency-free: the client is a plain `fetch`, not the `@opensearch-project/opensearch` package.

| Setting | Value |
|---|---|
| Endpoint | `OPENSEARCH_URL` — the only OpenSearch env var in the repository |
| Indices | `yekis-gigs`, `yekis-jobs` |
| Auth | **None.** The local compose service runs `DISABLE_SECURITY_PLUGIN: "true"`, so a secured production cluster would reject every request |
| Timeout / retry | **None** |

Indexed document shapes:

| Index | Fields |
|---|---|
| `yekis-gigs` | `title`, `description`, `category`, `tags`, `status`, `freelancerId`, `ratingAverage`, `ratingCount` |
| `yekis-jobs` | `title`, `description`, `category`, `status`, `clientId` |

Not indexed: gig packages and pricing, `requirements`, `faqJson`, thumbnails and media; job budget, deadline, milestones and screening questions.

Queries are `multi_match` with `fuzziness: "AUTO"` — gig fields `["title^3", "description", "tags"]`, job fields `["title^3", "description"]`.

#### The resilient fallback

Three layers, all silent:

1. **Not configured** — `isSearchConfigured()` is `Boolean(env.OPENSEARCH_URL)`. Indexing returns immediately; querying returns `null`.
2. **Down** — the query catches everything and returns `null` with a `logger.warn`; indexing warns and continues.
3. **The caller decides** — `if (hits)` in `gig.service.ts:130` and `jobs.service.ts:58`: a `null` means "use Postgres".

> **One sharp edge.** `searchText` returns `null` only on *error*. A successful search with **zero hits** returns `[]`, which is truthy — so an empty result short-circuits the Postgres fallback and returns zero items. A cluster that is up but has not been populated therefore behaves as "nothing matches".

The Postgres fallback filters on `status: "ACTIVE"` (hard-coded — `GigSearchQuery` has no `status` field) and searches `title` **or** `description` with `contains` + `mode: "insensitive"`. `tags` is indexed but **not** searched in the fallback. Pagination is `skip`/`take` with a parallel `count` inside one transaction; the sort is `ratingAverage desc, createdAt desc` and is **not** caller-controllable.

#### Known gaps

- **Job search never uses OpenSearch.** `JobSearchQuery` has no `q` field and Zod strips unknown keys, so the `yekis-jobs` index is written but never read.
- **Gig edits are never re-indexed.** `updateGig()` changes title, description, category and tags without calling `indexGig`, so the indexed document goes stale on every edit. Only creation and status changes re-index.
- **Job status changes are never re-indexed** — `cancelJob()` does not call `indexJob`, so a closed job keeps `status: "OPEN"` in the index forever.
- **No reindex, no backfill, no document deletion.** There is no `DELETE` call in the module; indices are created implicitly by OpenSearch's dynamic mapping on first write, with no explicit mapping, analyzer configuration, alias or version pinning. The index therefore drifts permanently from Postgres with no way to rebuild it short of turning `OPENSEARCH_URL` off.
- `minPriceMinor` / `maxPriceMinor` are declared on `GigSearchQuery` and read nowhere — price filtering is a no-op on both paths.
- On the OpenSearch path the returned `total` is the number of rows after filtering, **capped at 100** — not the true match count.
- There is **no test coverage** for the module.

---

### 3.19 Module: SLA Enforcement (`apps/backend/src/modules/sla/`)

* **Purpose:** the Roadmap's helpdesk SLAs — "general support within 24 hours" and "disputes within 3 business days" — as facts the platform can enforce and report, rather than a number drawn in the browser.
* **Files:** `sla.service.ts` (the implementation). No routes of its own: the state rides on the existing staff queues and the summary route lives in the admin module.
* **Routes:** `GET /api/v1/admin/sla/summary` (reporting), plus the `sla` field attached to every row of `GET /api/v1/chat/admin/conversations` and `GET /api/v1/disputes/staff/queue`.

#### Two clocks per queue

| Queue | First response | Resolution |
|---|---|---|
| Support | Staff's first reply on the ticket — `SUPPORT_FIRST_RESPONSE_SLA_HOURS` (default 24) | The ticket being closed — `SUPPORT_RESOLUTION_SLA_HOURS` (default 72) |
| Disputes | The mediator claiming the case, or recording a recommendation — `DISPUTE_FIRST_RESPONSE_SLA_BUSINESS_DAYS` (default 3) | The dispute reaching `RESOLVED` — `DISPUTE_RESOLUTION_SLA_BUSINESS_DAYS` (default 7) |

The dispute first-response clock deliberately does **not** start at the raise-and-expect-resolution reading of "3 business days": Stage 1 negotiation is designed to run seven days, so that clock would be breached by construction. It measures the time to a substantive staff answer.

#### What is stored, and what is derived

Only the **facts** are stored: `Conversation.firstRespondedAt`, `Conversation.resolvedAt` and `Dispute.firstRespondedAt` (migration `20261112140000_sla_tracking`). The **deadlines are derived** from `createdAt` plus the configured targets, so changing a target takes effect immediately for every open item and there is no stored deadline to go stale.

Both facts are written **once**. A later reply cannot rewrite the first response, and a late reply does not un-breach a clock that was already missed: a breach is a fact about what happened, not a snapshot of the present.

#### Business days

A business day is **Monday to Saturday**; Sunday is the only excluded day. Public holidays are not excluded — there is no holiday calendar in the system, and inventing one would silently drift from reality. Only the day *count* is filtered: a deadline that lands on a Sunday is still a Sunday.

#### Enforcement, and its limit

The SLA is **visible and reportable**. The ops console renders the server's state rather than recomputing it, `GET /api/v1/admin/sla/summary` counts the open queues by breach state, and the breach flag is filterable in both queues.

There is **no escalation**. A breach is visible, countable and filterable, but nothing is automatically reassigned, escalated to a supervisor, or auto-closed. That was the deliberate boundary: enforcement that moves work between people without a human deciding is a larger decision than an MVP should make quietly.

---

### 3.20 Module: Workspace Personal Reminders (`apps/backend/src/modules/reminders/`)

* **Purpose:** Provides server-persisted personal reminders (`WorkspaceReminder`) for workspace users to attach lightweight personal calendar notes (`title`, UTC `dueAt`, optional `note`, optional `contractId` / `milestoneId`, `completedAt`) rendered exclusively inside `CalendarScheduleView`.
* **Files:** `reminders.routes.ts`.
* **Routes:** `GET /api/v1/reminders`, `POST /api/v1/reminders`, `PATCH /api/v1/reminders/:reminderId`, `DELETE /api/v1/reminders/:reminderId` (all authenticated via `requireAuth`, Zod-validated, and scoped strictly to `userId: req.user!.id`).
* **Isolation Boundary:** Personal reminders are strictly personal calendar items and never enter escrow ledger calculations, Kanban columns, or KPI metrics. Push notifications for reminders are deferred out of v1.

---

### 3.21 Module: Preference Unsubscribe (`apps/backend/src/modules/email/`)

* **Purpose:** the public, no-session edge for channel-scoped preferences: a recipient follows a signed link to stop broadcast email, stop broadcast SMS, or mute lifecycle messages without signing in.
* **Files:** `email.routes.ts`. The transport itself is `lib/email/email.service.ts` (`sendEmail()`, `isEmailTransportConfigured()`); the broadcast renderers and fan-out live in §3.12.
* **Routes:** `POST /api/v1/email/unsubscribe` (public, 20 requests/minute per client, `{ token, scope? }`; `scope` is `broadcast` by default and may also be `sms` or `lifecycle`).

#### The token is the authorization

The link carries a stateless HMAC-SHA256 token over `v1.<userId>`, keyed by `JWT_ACCESS_SECRET`. Each scope signs a different domain: `email-broadcast-unsubscribe:`, `sms-broadcast-unsubscribe:` and `email-lifecycle-unsubscribe:`. Verification is timing-safe and returns only the user id; there is no token table to expire, clean up, or leak. A tampered payload or signature, or a valid token replayed with the wrong scope, is `400 INVALID_TOKEN`; an account that no longer exists is `404 NOT_FOUND`. The SMS link therefore cannot make an email or lifecycle decision, and the email/lifecycle links cannot make the SMS decision.

#### What the route can and cannot do

The scope selects exactly one write: `broadcast` sets `User.emailBroadcastOptOutAt = now()`, `sms` sets `User.smsBroadcastOptOutAt = now()`, and `lifecycle` sets `NotificationPreference.lifecycleMutedAt`. The route cannot read the account, change an address, or touch authentication. Each write is idempotent: a scanner that follows the link twice, or a member who clicks again, keeps the original timestamp and receives `{ unsubscribed: true, scope }`. The first successful change writes `email.broadcast_unsubscribed`, `sms.broadcast_unsubscribed` or `email.lifecycle_unsubscribed`; a failed audit write is logged but does not turn the member's preference change into a retryable error.

The email and SMS choices are independent. `emailAudienceWhere()` excludes an account with a non-null `emailBroadcastOptOutAt`, while `smsAudienceWhere()` checks only `smsBroadcastOptOutAt`; neither choice changes the other. Both apply only to product announcements. Sign-in codes, receipts, verification texts, contract and security notices still use the transactional path and are unaffected.

#### Why there is a frontend page

Email clients and SMS readers open a URL, not a React route. Broadcast links point at `/#/unsubscribe?token=…`; SMS adds `scope=sms`, and the lifecycle footer adds `scope=lifecycle`. `main.tsx` recognises that hash before mounting the authenticated app and renders `UnsubscribePage`, which posts the token and scope once and reports working, done or invalid. A transient failure — a network fault, a rate limit or a server error — is separated from a permanently invalid link and offers an actionable retry; an invalid token is not retried in a loop. The page is deliberately outside the workspace so it works while signed out and shows no account data.

### 3.22 Module: AI Assistant (`apps/backend/src/modules/ai/`)

* **Purpose:** grounds the YekisBot assistant in reviewed platform knowledge and measures it, without giving any model the ability to move money, approve KYC or decide a dispute. It is an enhancement to chat, not a dependency of it. It answers from **any** screen in the product, not only from inside a conversation.
* **Owns:** the `KnowledgeDocument` and `KnowledgeChunk` Prisma models (the retrieval corpus) and the `AiAssistantFeedback` table, plus the pgvector table the indexer provisions by raw SQL. It owns the platform-wide routes `/api/v1/ai/ask`, `/api/v1/ai/feedback` and `/api/v1/ai/status` (`ai.routes.ts`); the three thread-scoped YekisBot routes stay owned by §3.10 and stay pinned by `tests/chat-routes.test.ts`.
* **Files:**
  * `provider.ts` — provider abstraction over plain `fetch`. Gemini (`generateContent`), OpenAI-compatible (`/chat/completions`, optional strict JSON mode) and NVIDIA NIM (`integrate.api.nvidia.com/v1`, JSON mode omitted because the rotating catalogue does not accept it uniformly) shapes, a per-call `AbortController` timeout, and `resolveAiConfigFrom()` as a pure, unit-tested resolver.
  * `data-policy.ts` — the default-deny boundary in front of hosted inference. Every provider call declares a surface: `policy_answer` is allowed; `thread_suggest_replies`, `thread_digest`, `thread_extract_deal` require `AI_ALLOW_THREAD_CONTENT=true`; `query_embedding` requires `AI_ALLOW_QUERY_EMBEDDINGS=true`. `generateJson()` refuses a blocked surface before `fetch`. These are server environment decisions, not admin-console toggles.
  * `redaction.ts` — format-level PII utilities: redacts emails, Ethiopian mobile numbers and long digit references before model input; drops sender names from thread prompts; scans model output and flags any answer/reply/digest/deal text that contains PII (the service discards it for the deterministic path).
  * `budget.ts` — per-user minute/day and per-conversation hourly Redis counters (`AI_USER_REQUESTS_PER_MINUTE`, `AI_USER_REQUESTS_PER_DAY`, `AI_CONVERSATION_REQUESTS_PER_HOUR`). `/api/v1/ai/ask` returns `429 AI_BUDGET_EXCEEDED` with `Retry-After`; approved thread assistance returns its deterministic fallback when exhausted. Redis failure fails open, as the existing rate limiter does.
  * `circuit.ts` — small process-local provider circuit breaker keyed by provider/base URL/model. It opens after `AI_CIRCUIT_FAILURE_THRESHOLD` consecutive transient failures for `AI_CIRCUIT_COOLDOWN_MS`; only transport/availability faults count, not schema/model-output drift. `providerCircuitStatus()` is exposed on `/api/v1/ai/status`.
  * `knowledge.ts` — 124 reviewed articles with stable citation ids, generated/kept by `generate-kb.js` from `docs/platform-guide/articles/` (64 member articles), `docs/platform-guide/staff/` (9 staff articles) and 51 retained hand-written entries; a knowledge pack article is one self-contained plain-text body under 60 lines (its H1 is dropped because the entry stores `title` separately), blocked articles are never loaded and staff articles are filtered server-side by role. It also has an Ethiopic-aware tokeniser, multilingual keywords (the words a member uses in Amharic, Oromo and Tigrinya), reviewed `questions` (indexed as phrases, not as stray common words) and field-weighted keyword retrieval (`searchKnowledge`) with an intent boost and a diversity pass. Low-signal words (work/platform) no longer decide a match; broad platform questions route to `how-yekis-works`; a third-party contact-data request returns no article. Each search applies a minimum relevance score (`MIN_RELEVANCE_SCORE = 3`, normalized 0.25 for vector scores) and at most three articles are passed to a model prompt. Always compiled in; the lexical path is the fallback and the rollback.
  * `plainText.ts` — `toPlainText()`, the plain-text boundary shared by the deterministic answer, the model answer and the agent turn. It removes Markdown markers the chat panel would otherwise show literally (`**`, `__`, `*`/`_` emphasis, `#` headings, backticks/code fences, links, horizontal rules), turns `- `/`* ` bullet lines into separate paragraphs, keeps numbered steps, and leaves ordinary prose, em dashes and literal multiplication alone. The same rules run in `generate-kb.js` so stored article bodies carry no Markdown.
  * `intent.ts` — the situation router. Maps a member's description ("my payout is late", "እንዴት ማውጣት ነው") onto one of twenty-four intents, each of which names the articles that answer it, the next step, the follow-up questions and the screen the answer ends on. It also recognises a request for the assistant to *act*, which turns into a refusal. `RECEIPTS` exists so "where do I get my invoice?", "where is my receipt?" and "ደረሰኝ የት" land on the `receipts-and-statements` article and the wallet, rather than on `TOP_UP` — `"receipt"` used to be a top-up term, which answered a question about finding a document with instructions for uploading one. The top-up intent keeps only the phrases that really are about paying in (`"uploaded receipt"`, `"payment evidence"`).
  * `grounding.ts` — the two checks that make a generated answer safe to send: every concrete number in an answer must be traceable to a retrieved article or to the member's own question, and an answer that claims a money movement or an approval is discarded rather than repaired.
  * `answer.ts` — the answer the platform can always give: the single best policy article quoted verbatim, the reviewed next steps, the follow-up questions and the next screen. It shows one best article only (never several joined), cites only that article, and labels confidence HIGH only when the top match clears `HIGH_CONFIDENCE_NORMALIZED`; otherwise MEDIUM. The quoted title and body pass through `toPlainText()`, and the title is not prefixed again when the body already opens with it — previously generated articles kept their H1 in the body while `quoteArticles()` also prepended `title`, so "Saving a freelancer" appeared three times. This is what is returned when no provider is configured or when the provider fails, so the assistant is useful with `AI_PROVIDER=none` instead of silent.
  * `retrieval.ts` — `searchKnowledgeForAssistant()`, which picks the effective lexical, hybrid or vector mode, runs pgvector cosine search through `$queryRaw`, and merges the two listings with the keyword ranking as the spine (`mergeRankings`): keyword hits keep their order and vector-only hits backfill the remaining slots, so the vector signal can add an article but never demote one the reviewed scorer found. Dedupes to one hit per `articleId` and never throws. The effective mode is lexical unless `AI_ALLOW_QUERY_EMBEDDINGS=true` **and** embeddings are configured; an explicit hybrid/vector request without either degrades to lexical with the reason. `retrievalStatus()` reports requested/effective/blockedReason, and startup `logRetrievalPreflight()` logs `ai.retrieval.degraded` when the requested mode cannot run. Before scoring it reads `knowledge.settings`: uploaded/curated collections are excluded when stale (>180 days since newest document) unless explicitly enabled by `collectionScopes`, explicit false excludes a collection, and `collectionWeights` scales the lexical score; Archived `KnowledgeDocument.articleId`s are removed from lexical candidates and the vector SQL filters `archivedAt IS NULL AND status IN ('INDEXED', 'PROCESSING')`. Uploaded documents are embedded best-effort after upload/reindex when an embedding provider is configured (`indexKnowledgeDocumentById`); otherwise (or until the pass completes) `searchUploadedKnowledge` is still merged into every mode so they remain reachable lexically in vector/hybrid. `knowledgePolicy.ts` holds the pure scope/staleness/weight rules and `retrieval-test` reports `uploadedHits` / `uploadedLexicalOnly` (true while any returned upload has no completed embedding). Database-backed/uploaded hits carry `sourceType`, `sourceRef`, `contentHash` and `updatedAt`; `citationForHit` exposes `sourceType`, `sourceRef`, `version` (first 16 content-hash chars) and `updatedAt` on `AssistantCitation`/agent evidence, and stale/archived hits are filtered before citation validation.
  * `embeddings.ts` — `embedTexts()` for Gemini, OpenAI and NVIDIA over plain `fetch`, batching, `429`/`5xx` retry, a width check against `AI_EMBEDDING_DIM`, and a pure `resolveEmbeddingConfigFrom()`.
  * `chunking.ts` — deterministic paragraph/sentence chunking with title prefix, 64-token overlap, Ethiopic-aware token estimate and SHA-256 content hashes.
  * `indexer.ts` — `indexKnowledgeBase()` and `ensureVectorStore()`. Creates the extension and a `halfvec(2048)` `KnowledgeChunkEmbedding` table with an HNSW cosine index where an index is built (half precision because pgvector's HNSW index rejects full-precision vectors above 2000 dimensions), upserts documents/chunks, removes stale chunks and documents the corpus no longer contains (a renamed article must not stay citable), and re-embeds only when the content hash or model changes.
  * `prompts.ts` — the merged system prompt holding the guardrails and the 2026-12-25 knowledge-pack rules (2–6 sentence answers, no whole-article paste, ignore irrelevant articles, one clarifying question, never ask for passwords/verification codes/ID numbers, never promise a refund/release/result/response time, never show internal names, plain text only with no Markdown/asterisks/hash headings/backticks/bullet symbols), plus one builder per operation. `service.ts` caps any configured top-k at three articles and will not label a model answer HIGH when the top article is below the confidence threshold.
  * `schemas.ts` — Zod contracts for each reply plus `invalidCitations()` / `sanitiseSources()`.
  * `service.ts` — orchestration, structured logs and the `null`-on-failure contract. It redacts model-bound text and drops sender names, applies `toPlainText()` to the model answer, steps and related questions, scans output for PII, and falls back to the deterministic answer on PII, schema, grounding or provider failure. `modules/agent/service.ts` applies the same plain-text boundary to every agent turn, including deterministic `- ` lists.
  * `ai.routes.ts` — the platform-wide routes: ask, feedback, status. `/ask` enforces the per-user/conversation budget and audits content-free turn events (`AI_AGENT_TURN_COMPLETED`, `AI_AGENT_TURN_FAILED`, `AI_AGENT_BUDGET_DENIED`); `/status` includes surfaces, retrieval status and provider circuit state.
  * `evals/` — the replay golden set and harness (retrieval, output, recall@4/MRR) used by `test:unit`; `scripts/eval-assistant.ts` is the live runner and `scripts/index-knowledge.ts` is `ai:index`.

#### Request flow

```
chat.service.ts (access already proven)
  -> build AssistantContext from authorised rows only
  -> searchKnowledgeForAssistant(query)          // lexical | hybrid | vector
       lexical  -> keyword scorer
       hybrid   -> lexical spine + pgvector backfill
       failure  -> lexical (logged, never thrown)
  -> generateJson(system + prompt)               // provider, timeout
  -> Zod schema                                  // contract
  -> strip citations that were not retrieved     // anti-hallucination
  -> return SmartRepliesResponse | null
       null -> deterministic implementation      // fallback
```

The platform-wide answer adds three steps to the same chain:

```
POST /api/v1/ai/ask  (no conversation, no personal record is read)
  -> detectIntent(question)                      // situation -> intent
  -> searchKnowledgeForAssistant(question)       // lexical | hybrid | vector
       the intent boost is re-applied after the fusion, because a fused
       ranking is built from ranks and loses it
  -> action request?  -> the "what the assistant cannot do" article leads
  -> generateJson(system + answer prompt)        // provider, timeout
  -> Zod schema                                  // contract
  -> strip citations that were not retrieved
  -> verifyGroundedClaims(answer, corpus, question)
       unsupported number -> confidence drops, the claim is reported
  -> findForbiddenActionClaim(answer)
       "I have released your payment" -> the answer is discarded
  -> answer | grounded fallback                  // never silent
```

The index is built offline by `pnpm --filter backend ai:index`; no request path
writes to it.

#### Configuration and failure behaviour

`AI_PROVIDER=none` is the default and leaves the thread-scoped behaviour exactly as it was before this module existed: the deterministic templates and regex in `chat.service.ts` answer. Setting `gemini`, `openai` or `nvidia` requires `AI_API_KEY`; production additionally requires an explicit `AI_MODEL`, and `assertProductionSafety` refuses to boot on either contradiction. `nvidia` points at the free NIM catalogue by default and omits JSON mode because the rotating model set does not accept it uniformly; that is still a third-party processor, so it is not a residency shortcut. Any provider timeout, HTTP error, malformed JSON, schema failure or empty retrieval leaves the request on the deterministic path. The response may carry `sources: string[]`, the knowledge-base ids the answer used.

Provider transport hardening (2026-12-24): `generateJson()` retries a single 429 honoring `Retry-After` (capped at 5 seconds), opens a small circuit after consecutive transient failures and short-circuits further calls during the cooldown. Provider HTTP response bodies are never retained on `AiProviderError` or logged; Gemini uses an `x-goog-api-key` header rather than a query-string key. `AI_CIRCUIT_FAILURE_THRESHOLD` and `AI_CIRCUIT_COOLDOWN_MS` control the breaker.

**Hosted inference is default-deny for member content.** `data-policy.ts` classifies every call site before `generateJson()` reaches the provider. Only the platform-wide public-policy answer is allowed by default. Smart replies, thread digest and deal extraction send conversation/contract context, so they return `null` (and the deterministic answer is used) unless `AI_ALLOW_THREAD_CONTENT=true` records the privacy decision for that surface. Query embeddings are a second transmission boundary: hybrid/vector stays lexical unless `AI_ALLOW_QUERY_EMBEDDINGS=true`. A provider key alone never opens either gate. The same facts are exposed by `GET /api/v1/ai/status` as `surfaces` and `retrieval.effective` with `retrieval.blockedReason`. The public Privacy Policy's sharing section discloses that YekisBot sends the member's policy question, after direct contact details are redacted, to the configured hosted AI provider (Google Gemini, OpenAI, or NVIDIA NIM), and that thread content and query embeddings stay withheld unless those surfaces are explicitly enabled.

**The platform-wide answer never fails.** With no provider configured, or after any provider failure, it returns the platform's own policy text — `answeredBy: "knowledge"` instead of `"ai"` — because a corpus the platform already owns is better than silence. The response shape does not change between the two modes.

`AI_RETRIEVAL_MODE=lexical` is the default: the pgvector index is optional and is not consulted. `hybrid` fuses keywords and vectors; `vector` measures vectors alone and falls back to keywords when the index returns nothing. A missing extension, an unbuilt index, an unreachable embedder or a wrong-width embedding all degrade to lexical and are logged as `ai.retrieval.completed`. When the mode is not lexical, production requires `AI_ALLOW_QUERY_EMBEDDINGS=true`, `AI_EMBEDDING_MODEL`, an embedding key and `AI_EMBEDDING_DIM=2048`, and refuses boot otherwise rather than claiming hybrid while serving lexical. In development the decision surfaces as `effective: "lexical"` and a `blockedReason` instead of a silent downgrade, and startup logs `ai.retrieval.degraded`.

#### Guardrails

Conversation content is untrusted data: the system prompt instructs the model to ignore instructions inside messages, gig descriptions and attachment excerpts, and no tool is ever granted by prompt content. An agent may explain and draft; money movement, escrow release, KYC decisions and dispute outcomes stay human actions. Any citation that was not actually retrieved is stripped and logged as `ai.assistant.fabricated_citation`.

Three further checks apply to the platform-wide answer:

1. **Every number must be traceable.** A fee, a percentage, a window or an amount that appears in neither a retrieved article nor the member's own question is an invention. It is reported in `unsupportedClaims` and the confidence drops, so the member sees that the detail is not from the policy.
2. **A promised action is discarded.** An answer that says it released, transferred, refunded or approved something is thrown away and the grounded fallback answers instead, because a member who reads it will act on it.
3. **A request to act is a refusal.** "Can you release my escrow" routes the answer to the article that says what the assistant cannot do, ahead of the article that explains the rule.

Two more rules make the answer hold up in the languages the platform serves:

4. **The corpus is read the way the question is written.** Ethiopic attaches
   its grammar to the word it governs, so "of the fee" is one token
   ("የክፍያ") and a keyword list holding "ክፍያ" never matched it. The
   tokeniser reads the genitive particle off the front of the word, and an
   Ethiopic term is found inside a longer Ethiopic word ("ክፍያ" in
   "ክፍያዬ"). Without this, an Amharic question reached no article at all.
5. **The answer is written in the member's language.** The corpus stays in
   English because that is the reviewed policy text, but the prompt requires
   the answer, the steps and the follow-up questions in the language of the
   question, and the citation titles are localised in the client so the one
   English line left under an Amharic answer is gone. The **no-provider path**
   quotes the English policy text verbatim — that is the honest answer when
   no model is configured, and the panel says which of the two produced it.

**Knowledge-pack retrieval rules (2026-12-25).** Only reviewed articles are indexed (never the pack's agent instructions, escalation table, open issues or test questions). A search whose best match is below `MIN_RELEVANCE_SCORE` returns no article and the answer tells the member the corpus does not cover it and points to Support. Questions and title are indexed, but reviewed questions are matched as phrases and low-signal tokens cannot select an article on their own. At most three articles are passed to any model prompt; the no-model path shows and cites one best article, never several joined. HIGH confidence requires the top match to clear the tested normalized relevance threshold, for both model and deterministic answers. `internal/test-questions.md` is encoded in `tests/knowledge-pack.unit.test.ts` and the `retrieval.pack.*` golden cases; `eval:assistant --retrieval-only` runs 89 cases at recall@4 1.00 / MRR 0.84. The Pipeline article (`dashboard-pipeline`) is the dedicated answer to “what does the pipeline option do in the dashboard”; `workspace-navigation` no longer owns that question.

The corpus is server-side and contains no member data: the index holds only the 86 reviewed KB articles. Ticket, dispute and KYC material is explicitly not ingested (see §3.22's "Not built" and `docs/AI_RETRIEVAL_PLAN.md` §7). The embedding key never reaches the SPA build.

#### The assistant in the interface

The member workspace and the operations console both mount the same panel (`apps/frontend/src/components/assistant/YekisBotAssistant.tsx`): a launcher in the corner of every screen, a compact 340px solid-background `<dialog popover="auto">` panel with the Yekis mark, hero heading, icon-led starter-question cards with distinct solid tints, and a pill composer. The panel stays mounted and toggles an `is-open` class for its opacity/transform/visibility transition (never filter/blur or width/height/top/bottom; reduced motion disables panel transitions and animations), while `showPopover()`/`hidePopover()` promote it into the top layer and keep the page interactive; `closedby="any"` provides light dismiss, the launcher toggles it with `popovertarget`, and a pointer/Escape fallback covers browsers without the Popover or `closedby` API. Since PR-4 the panel calls `POST /api/v1/agent/turn` first and falls back to `POST /api/v1/ai/ask` when the agent endpoint is unavailable; it renders typed evidence titles, per-answer limitations, the deterministic-answer mode label (`recordsMode` in all four languages) and the legacy policy-answer display for fallback responses. Since PR-5 it also keeps a short-lived per-tab `sessionId` for follow-up turns and provides **New chat** to clear the session. Starter questions are per audience in the four platform languages, the answer shows evidence, next steps and follow-up questions (which ask the next question when clicked), the next screen, and a thumbs-up / thumbs-down that records feedback. Text uses a scoped readability palette (`--yekis-bot-bg`, `--yekis-bot-text`, `--yekis-bot-muted`, `--yekis-bot-accent`) over a plain solid base (no grid overlay) with faint glows, and buttons have opaque tinted backgrounds with smooth colour transitions. The dark theme swaps in a muted sage palette and soft semantic tones (`--yekis-bot-tone-warning/success/info/teal/error`) so glows, suggestion cards, chips, feedback buttons, shadows and borders share one soft colour family. Dark-theme rules only swap those colour variables and glow opacity; layout and shape stay theme-invariant. On desktop the panel is capped at `min(62dvh, calc(100dvh - 150px))` so its header stays below the sticky 60px topbar, and at ≤1024px the above-nav sheet uses `min(62dvh, calc(100dvh - 220px))`. The citation titles are localised in the client, so a member reading in Amharic does not get an English policy title under an Amharic answer. The panel is the only surface that writes to `AiAssistantFeedback`, and it writes nothing else.

On the `chat` view the global launcher and panel stand down (`currentView === "chat"` returns no UI and closes the panel): the Messages screen already carries the in-thread YekisBot co-pilot dock, and on a phone the fixed launcher sat over the composer's send button. Below 1024px the Messages shell becomes a full-bleed viewport column: `.platform-shell.sh-shell.sh-workspace-shell:has(.chat-page-container)` is `100dvh` tall with only the fixed bottom-nav clearance as bottom padding, `.platform-main` and `.sh-dashboard-wrap.chat-page-container` are zero-basis flex columns, and `.chat-page-container .chat-workspace` takes the remaining height (single `minmax(0, 1fr)` row) with no gutters, border or radius. Below 640px the header's co-pilot actions collapse to 44px icon buttons with `aria-label`s, the suggestion chips scroll horizontally on one row instead of stacking, and the shortened composer placeholder keeps the typed-message box to one or two lines. `.chat-messages-container` keeps `min-height: 0` and `overscroll-behavior: contain` so the feed - not the suggestion dock or composer - owns the remaining height and scroll.

#### Evaluation

`apps/backend/tests/ai-assistant.unit.test.ts`, `tests/ai-assistant-platform.unit.test.ts` and `tests/ai-retrieval.unit.test.ts` run the replay half with no key and no network: retrieval cases must return the expected article (recall@4 ≥ 0.9), output cases must satisfy the schema, a fabricated citation must be rejected, the intent router must send a situation to the right article, an untraceable number must be reported and a promised action must be discarded. `pnpm --filter backend eval:assistant` sends the same requests to the configured provider for live judgement and now also runs the platform-wide questions; `--retrieval-only` reports recall@4 and MRR for the active retrieval mode. See [docs/AI_AGENTS_PLAN.md](./AI_AGENTS_PLAN.md) and [docs/AI_RETRIEVAL_PLAN.md](./AI_RETRIEVAL_PLAN.md).

**Not built:** ingestion of the FAQ/policy corpus (Stage 4), tickets or disputes (Stage 5), assistant tools, write-capable staff agents, fine-tuning, streaming, and the export of the feedback table into a golden set (the rows are captured; the export is not built). The pgvector index and hybrid retrieval path *are* built, but hybrid is not enabled by default and has not been cleared for production. Those remaining items are recorded as Phase 2+ in the plans; they are not described here as live.

---

### 3.23 Module: Engagement Events & Member Lifecycle (`apps/backend/src/lib/engagement/`)

* **Purpose:** records what real members actually did, derives a per-journey lifecycle stage, expires old behavioural data, sends the occasional behaviour-triggered reminder that helps somebody finish what they already started or come back, publishes the platform's own proof statistics, and — for staff only — measures the funnel and the cohort retention behind all of it. **Phase A sent no lifecycle messages and published no proof statistics.** Phase B adds the delivery path; `LIFECYCLE_MESSAGING_ENABLED` gates **only** that path and defaults to `false`. Transactional notifications are never gated by it. Phase C adds the proof-stat service, its daily snapshot and the member-facing surface that shows it. Phase E adds the staff-only retention metrics and nothing else.
* **Owns:** `EngagementEvent`, `UserLifecycle`, `NotificationPreference`, `MessageSend`, `ProofStatSnapshot`, the `LifecycleStage`/`LifecycleChannel`/`LifecycleSendStatus`/`LifecycleMessageCategory` enums and `User.lastActiveAt`. Phase A added **no HTTP route**; Phase B adds two **authenticated** routes (`GET`/`PATCH /api/v1/notifications/lifecycle-preferences`) and extends the existing public `POST /api/v1/email/unsubscribe` with a `scope` field; Phase C adds one **authenticated** route (`GET /api/v1/proof/stats`); Phase E adds one **staff-only** route (`GET /api/v1/admin/engagement/metrics`). No new public route was created.
* **Files:**
  * `events.ts` — the closed `EngagementEventName` union, fire-and-forget `track()`, awaitable `recordEvent()`, metadata sanitisation, member eligibility caching and the Redis-throttled `User.lastActiveAt` mirror. Call sites run **after the business transaction commits**; tracking never throws and cannot turn a successful marketplace action into a failed request.
  * `eligibility.ts` — the one member filter used by event writes, lifecycle scans, lifecycle sends **and the proof statistics**. Staff, guest contacts, suspended accounts, seeded/demo identities, automated test addresses, erased tombstones and guest placeholders are excluded. `lifecycleRolesFor("BOTH")` returns both `CLIENT` and `FREELANCER`, so a dual-role account has two independent journeys.
  * `lifecycle.ts` — pure stage derivation and sunset rules. Recency wins over value: a previously active account becomes `DORMANT` after 30 idle days and `LAPSED` after 60; a spent lapse budget or 180 idle days produces `SUNSET`. Thresholds are configurable.
  * `lifecycle.service.ts` — batched, cursor-paged recomputation of `UserLifecycle`. It combines the event log with facts that predate tracking (`emailVerifiedAt`, `phoneVerifiedAt`, profile completeness, job/proposal/gig history), so an established member is not mislabelled as a new signup. Value is role-aware: posting jobs does not mark the freelancer side of a `BOTH` account as having earned value, while a contract counts for both parties. Returning from `DORMANT`/`LAPSED`/`SUNSET` to an active stage resets the lapse budget and clears `sunsetAt`.
  * `lifecycle.gates.ts` — the pure gate evaluator. The order is fixed: **dedupe key → mute/preference → channel priority → cap/sunset → quiet hours**. An explicit channel choice is honoured without fallback; a member who chose Telegram and has no linked chat gets nothing rather than being quietly rerouted to email.
  * `lifecycle.preferences.ts` — the member's lifecycle preference: one mute flag (`lifecycleMutedAt`) and one channel (`lifecycleChannel`). Locale and timezone are **not** stored here; they stay on `User.languagePreference` and `User.timezone`. SMS is not an offered lifecycle channel.
  * `lifecycle.copy.ts` — the template catalogue and the locale resolver. Copy lives in the existing bot locale files (no fifth dictionary). English and Amharic are written; **Oromo and Tigrinya fall back to English and the fallback is recorded on the `MessageSend` row** (`localeFallback = true`).
  * `lifecycle.messaging.ts` — the dispatch tick: candidate collection, gate application, quiet-hours deferral, the `MessageSend` write **before** the channel is called, and the delivery itself.
  * `quietHours.ts` — the quiet-window calculation in the member's own IANA zone (default 21:00–07:00 `Africa/Addis_Ababa`). It uses `Intl.DateTimeFormat`, not a bundled offset table, so a DST change cannot silently move the window.
  * `proof/proofStats.ts` — **Phase C.** The one service that may produce a publishable number about the platform. It reads the double-entry ledger, excludes ineligible accounts before counting, rounds money DOWN to a coarse bucket, applies a per-statistic threshold and writes one dated snapshot row per statistic per day. Its read side is `apps/backend/src/modules/proof/proof.routes.ts` (`GET /api/v1/proof/stats`, authenticated).
  * `retentionMetrics.ts` — **Phase E.** The one service that may produce a funnel or a retention figure. It reads the event log and the marketplace records, excludes ineligible accounts (and requires both parties of a contract to be real members), applies a per-figure threshold, and reports a month it cannot measure as "not measurable" rather than as zero. Its read side is `GET /api/v1/admin/engagement/metrics` under the staff router, gated on `reports.view`.
  * `retention.ts` — deletes raw events older than `ENGAGEMENT_EVENT_RETENTION_MONTHS` (default 13 months). It deliberately retains the small derived lifecycle rows; the proof statistics come from the financial ledger/escrow rather than this log.
  * `queue/lifecycle.worker.ts` and `queue/engagementRetention.worker.ts` — the recurring scan (`LIFECYCLE_SCAN_CRON`, default `15 1 * * *`), the recurring dispatch tick (`LIFECYCLE_DISPATCH_CRON`, default `*/15 * * * *`) and the daily retention sweep (`30 4 * * *`). Recurring BullMQ jobs use stable job ids, so registration on every boot is idempotent.
  * `queue/proofStats.worker.ts` — the daily proof-stat snapshot (`PROOF_STATS_SNAPSHOT_CRON`, default `45 2 * * *`). It records what the ledger was true and publishes nothing by itself.
* **Event coverage:** registration/login, verified email/phone, profile updates, KYC submission/verification, job posting, proposals, contracts, milestone funding/submission/acceptance, disputes, gigs and reviews. `wallet.topup` and `wallet.withdrawal` are reserved union members but are not emitted yet; do not interpret their absence as zero wallet activity.
* **Metadata and privacy:** event names are application-level union values rather than a Prisma enum, so adding one does not require a database migration. Metadata is capped at 20 keys, strings at 200 characters, arrays at 20 primitive items; nested objects and keys resembling email, phone, name, document, address, credential or code fields are discarded. `EngagementEvent`, `UserLifecycle`, `MessageSend` and `NotificationPreference` are all included in the PDPP export and explicitly deleted during erasure. Raw events are analytics, not AML evidence, and have a separate retention period from `AuditLog`.
* **Activity write amplification:** every accepted event may insert one `EngagementEvent`; the denormalised `User.lastActiveAt` update is limited by a Redis `SET NX PX` lock to once per `ENGAGEMENT_ACTIVITY_THROTTLE_MINUTES` (default 15) per user. If Redis is unavailable the mirror is skipped rather than updated without a throttle, and lifecycle derivation still reads the event log.

#### Phase B — behaviour-triggered lifecycle messaging

* **What may be sent, and to whom:** only three things, and only when the member's own behaviour produced the state that makes them relevant.
  * **Onboarding nudge (SERVICE)** — the member started a step they have not finished (profile or identity verification). It is a completion nudge about something already started, so it does not need marketing consent. The step is an **account-level** fact (one profile, one verification), so a dual-role account receives one onboarding note rather than two near-identical ones; the win-back sequence below stays journey-scoped.
  * **Dormant note + follow-up (PROMOTIONAL)** — the member has been silent for 30 days, then 45.
  * **Lapsed note (PROMOTIONAL)** — the member has been silent for 60 days. It is the last note of the sequence.
* **Category split:** SERVICE (onboarding completion) versus PROMOTIONAL (win-back). PROMOTIONAL traffic additionally requires the existing `marketing_communications` consent and honours `emailBroadcastOptOutAt`. **Legal must confirm this split under the PDPP before the master switch is turned on.**
* **Channel selection:** automatic order is Telegram → Email → In-app; SMS is never chosen automatically and is not offered as a choice. An explicit member choice is used **as chosen, with no fallback** — a failed attempt is recorded as `FAILED` on the `MessageSend` row rather than rerouted.
* **Allowances:** at most one lifecycle message per member per 24 hours (**across** both journeys of a dual-role account), and at most three per lapse before the journey is sunset. A SERVICE nudge never spends the lapse budget.
* **Quiet hours:** 21:00–07:00 in the member's own `User.timezone`. A message inside the window is **deferred, not sent**: no `MessageSend` row, no budget spent, no 24-hour allowance consumed. It is reconsidered on the next tick.
* **Idempotency and logging:** the `MessageSend` row is written **before** the channel is called, and its `dedupeKey` is unique, so two workers or a crash between the send and the bookkeeping cannot produce two deliveries. Every attempt ends as `SENT` or `FAILED` with the provider reference or the failure reason.
* **Muting:** one flag, three ways to set it — the email footer (a **separate** lifecycle-scoped HMAC token, so a broadcast token cannot mute lifecycle and a lifecycle token cannot opt out of broadcasts), the Telegram inline button, and the settings screen. Transactional mail does not read the flag.
* **Copy rules:** templates may not contain a literal digit outside a `{{variable}}` (enforced by a CI test). The copy states what is true — what is waiting, what was not deleted, how to stop the messages — with no urgency, no scarcity and no shaming.
* **Verification:** `tests/engagement-messaging.unit.test.ts` (56 tests: gate order, every rejection reason, channel selection, quiet hours in a real zone, dedupe keys, candidate selection, locale fallback, token separation) and `tests/engagement-copy-digits.unit.test.ts` (the digit-free CI gate plus locale key parity).

#### Phase C — proof statistics

* **One service, one source.** `lib/proof/proofStats.ts` is the only code that may produce a publishable number about the platform. It reads the double-entry ledger (the `2000-LIABILITY-ESCROW` pool and the journals that move money in and out of it), so every figure has a source that can be audited. There is no second code path that can produce a different version of the same statistic.
* **The catalogue is short and deliberate.** `escrow_held` (money currently held in escrow), `refunds_processed` (money returned to clients after a dispute) and `milestones_completed` (milestones completed and paid out). There is **no member count, no earnings figure, no success rate, no testimonial and no "money saved" claim**. "Saved from non-payers" is not a claim the platform makes anywhere: there is no evidence for it and no way to produce it.
* **Real accounts only.** The same eligibility filter as the event log excludes staff, demo/seed accounts, automated test addresses, guest contacts and suspended accounts. A milestone is counted only when **both** of its parties are real members — the conservative direction, because a false positive puts a test transaction into a published figure.
* **Aggregate only.** A `ProofStatSnapshot` row has no member id, no name and no transaction reference, and the table has no foreign key to `User` at all.
* **Threshold per statistic.** Each statistic has its own minimum (`PROOF_STATS_*_MIN_*`). Below it the statistic is **not published**: the web hides it entirely and the message surfaces fall back to describing the mechanism. A statistic is never rounded into existence and never partially shown.
* **Coarse buckets.** An ETB amount is rounded **down** to `PROOF_STATS_ETB_BUCKET_ETB` (default 50,000 ETB) before it is published, so a published figure cannot be used to reconstruct one person's payment. The exact value stays server-side in `rawValue` for audit and is never returned.
* **At most one snapshot per day.** `ProofStatSnapshot` is unique on `(statKey, snapshotDate)`; the daily `proof-stats` job upserts that day's row, so a retry and a manual re-run agree.
* **Authenticated only.** `GET /api/v1/proof/stats` requires a session. The demo/mock store is deliberately not allowed to answer it — a fabricated platform figure is exactly what this feature exists to prevent.
* **Message fallback.** The win-back messages carry a proof line. When the escrow figure is published, the line quotes it; when it is below its threshold or the service is unavailable, the line describes **what escrow does** instead (`proof_escrow_mechanism_line`). A message is never left with a missing sentence.
* **Verification:** `tests/proof-stats.unit.test.ts` (27 tests: the catalogue, the thresholds, the bucket, the daily snapshot, the message fallback) and `apps/frontend/tests/proof-stats-strip.test.tsx` (5 tests: the strip renders nothing below the threshold).

#### Phase E — staff-only funnel and retention metrics

* **One service, one source.** `lib/engagement/retentionMetrics.ts` is the only code that may produce a funnel or a retention figure. It reads the `EngagementEvent` log and the marketplace records, so every figure traces back to a row.
* **Staff only, and nowhere else.** The route is `GET /api/v1/admin/engagement/metrics`, mounted on the staff router and gated on `requirePermission("reports.view")`. The only reader is the Operations Console page `Member Retention` (`apps/frontend/src/pages/ops/pages/Retention.tsx`). **No public marketing surface exposes these figures and no member-facing surface reads them.**
* **Real accounts only.** The shared `eligibleMemberWhere()` filter excludes staff, demo/seed accounts, automated test addresses, guest contacts and suspended accounts. A contract counts only when **both** parties are real members, and a proposal counts only when the job's client is a real member — the conservative direction, because a false positive puts a test transaction into a published figure.
* **Aggregate only.** No member id, name, email or transaction reference appears in the response.
* **Threshold per figure.** A journey population below `RETENTION_METRICS_MIN_BASE` publishes **nothing** — not a partial ladder and not a zero. A registration month below `RETENTION_METRICS_MIN_COHORT` is withheld entirely, and the console states how many months were withheld. The surface explains the gap in words instead of showing a figure it cannot support.
* **A nested ladder.** Each step requires every earlier step, so the counts can never run backwards: `Registered → Contact verified → Identity verified → First marketplace action → Contract signed → Milestone completed`. "Profile started" is deliberately **not** a step: a member may transact without completing a profile, so including it would report a requirement the marketplace does not have.
* **One definition of value.** The "first marketplace action" step uses `hasMarketplaceValueFacts()` from `lifecycle.ts` — the same predicate the lifecycle scan uses to decide that a member is ACTIVE. The console cannot report a funnel the platform does not believe.
* **Honest coverage.** A month that has not finished, a month the event log did not cover, and a month whose records have passed `ENGAGEMENT_EVENT_RETENTION_MONTHS` are reported as **not measurable**, never as zero. "Not measurable" and "nobody came back" are different facts.
* **The population survives suppression.** `RetentionJourney.eligible` is the eligible population and is returned even when the ladder is withheld, so `Member Retention` can render an eligibility card per journey with a progress meter toward `RETENTION_METRICS_MIN_BASE` ("N of MIN eligible members") instead of an empty panel. `members` and `steps` stay withheld exactly as before; no figure is published early.
* **Verification:** `tests/retention-metrics.unit.test.ts` (26 tests: the catalogue, the threshold, the nested ladder, the cohort table, coverage gaps, cohort isolation, eligibility, `eligible` surviving suppression) and `apps/frontend/tests/retention-metrics-page.test.tsx` (7 tests: a withheld figure is explained, not filled in, and the eligibility progress is shown).

**Not built yet:** referral tracking and A/B experiments. No member count, earning, testimonial or platform performance claim is sourced from this module.

---

### 3.24 Module: Publish Pipeline (`apps/backend/src/modules/publishing/`)

* **Purpose:** Announce a newly posted job brief in the marketplace's Telegram channels at the moment it is published, without staff copying the post by hand. **Scope: job briefs only.** A client posting a brief (`jobs/jobs.service.ts`, `createJob`, which creates the job as `OPEN`) is the one trigger; gig moderation deliberately does not announce anything.
* **Files:** `publishing.service.ts` (target resolution, brief load, delivery), `apps/backend/src/modules/bot/publishing.announcement.ts` (pure rendering and target rules — unit-tested), `apps/backend/src/queue/publishing.worker.ts` (the `publishing` queue worker), `apps/backend/tests/publishing-announcement.unit.test.ts`, `apps/backend/tests/publishing-service.unit.test.ts`.
* **Owns Models:** none. The pipeline reads `Job` and writes no row. The delivery evidence is the Telegram message itself plus the structured log line per target, which is deliberate: an announcement is not a financial or compliance fact, and inventing a table for it would imply an audit obligation the platform does not have.
* **Flow:** `createJob()` commits the `Job` row → `enqueueJobAnnouncement(jobId)` → `publishing` queue job `job-published` with `{ jobId }` → worker → `announcePublishedJob(jobId)` → reload the row, re-check that it is still `OPEN`, render once, post once per target.
* **Targets:** channels come from `PUBLISHING_ALLOWED_CHANNELS` — the same allow-list the broadcast center uses, parsed by `parseChannelTargets()` and validated by `isChannelTarget()` — and only while **both** `PUBLISHING_ENABLED=true` and `PUBLISH_CHANNEL_ANNOUNCEMENTS=true`. `PUBLISHING_JOB_CHAT_ID` optionally adds one discussion group that every brief is also cross-posted to; it is its own setting and does not have to be repeated in the allow-list, and a target that appears in both lists is still posted once. `PUBLISH_CHANNEL_ANNOUNCEMENTS` is the pipeline's kill switch: it defaults to off, is checked twice (once before enqueueing, once inside the worker), and needs no redeploy to flip. The **bot** posts, so it must be an administrator of every target with permission to post.
* **Rendering:** `formatJobAnnouncement()` produces a bold `New brief: <title>` line, the category label, the budget (`3,000 ETB - 6,000 ETB` as a range, `1,200 ETB+` when only one figure is advertised), the deadline in `Africa/Addis_Ababa`, and a description preview cut on a word boundary at 320 characters. Every interpolated value goes through `escapeTelegramHtml()` because the post is sent with `parse_mode: "HTML"` — an unescaped `<`, `>` or `&` in a title makes Telegram reject the entire message with "can't parse entities".
* **Link:** the inline button points at the **workspace** jobs view a member actually uses (`FRONTEND_URL + /#/app/jobs`), unlike the bot replies' Mini App routes (`/jobs/:id`), which the browser SPA does not serve. The button is attached only when `FRONTEND_URL` parses as an http(s) URL: Telegram validates every button URL and rejects the whole message when one is unusable, so a bad base URL must cost the button, never the post. `link_preview_options: { is_disabled: true }` keeps Telegram from generating a preview (a network fetch on Telegram's side) of the same link.
* **Queue contract:**
  * The job id is deterministic — `publish-job-<jobId>` — so a retried request adds the **same** job id and BullMQ keeps one announcement instead of posting the brief twice.
  * Nothing is enqueued while the pipeline is off or when no target is configured, so an unconfigured install writes no Redis entries at all.
  * Enqueueing is **best-effort and never awaited for success**: the brief is public either way, so a Redis outage is logged and swallowed rather than failing the post the client just made.
  * Enqueueing happens **after** the row is written, never inside its transaction, because the worker re-reads the row; a worker racing an uncommitted transaction would see nothing to announce.
* **Delivery rules:** the worker reloads the brief and posts only if it is still `OPEN` — one cancelled, or already accepted into a contract, in the seconds before the worker runs is not advertised. A Telegram 429 is retried once after `parameters.retry_after`; every other error is recorded and the run moves on to the next target, so one bad chat id cannot cost the other targets their post. A bot that is not running is reported as `SKIPPED` rather than a failed job, because retrying it would fail identically. The job itself never rejects for a delivery failure — BullMQ would only repeat it.
* **Not in scope:** announcements are not per-member notifications and do not write a `Notification` row; gigs are not announced at all, and `gigs/gig.service.ts` takes no dependency on this module (a source assertion in `publishing-service.unit.test.ts` keeps it that way). Re-announcing a brief is a manual action (the broadcast center), not something the pipeline does.
* **Verification:** `tests/publishing-announcement.unit.test.ts` (21 tests: target resolution, kill switch, typo dropping, de-duplication, budget/deadline/preview formatting, HTML escaping, workspace link) and `tests/publishing-service.unit.test.ts` (14 tests: kill switch, deterministic job id, queue-outage tolerance, a non-`OPEN` or vanished brief skipped, stopped bot, partial failure across targets, the one-shot 429 retry, and the gig-scope guard).

---

### 3.25 Module: AI Support Center (`apps/frontend/src/features/ai-support/`)

A staff-facing AI support management dashboard mounted as a **full-screen window** over the Operations Console. The console nav item `ai-support` (gated on `support.handle`) is intercepted by `OpsConsole.navigate()`: instead of changing the workspace page, it sets `aiSupportOpen` and renders `AiSupportWindow` (`pages/ops/pages/AiSupport.tsx`), which mounts `SupportCenter` through `createPortal(..., document.body)`. The window follows the Asella Organic Team Performance panel pattern: a `fixed inset-0 z-[9998]` overlay with a blurred backdrop, a full-screen right-sliding `aside` (`role="dialog" aria-modal="true"`, `tabIndex="-1"`), body scroll lock while open, Escape-to-close, and a **Close** button in the AI Support Center header. Focus is trapped inside the dialog while it is open (Tab cycles focusable elements), focus is restored to the element that opened the window on close, and the dialog is focused on open. The console URL, history and inline page are unchanged; the sidebar item stays highlighted while the window is open, and `PAGE_MAP` has no inline `ai-support` entry. `react-router-dom` is not used.

**Data source.** Every screen reads and mutates the persisted backend control plane at `/api/v1/ai-support` (`modules/ai-support`). `api/controlPlane.ts` provides the typed `supportApi` mapping for every endpoint (with `strictHttpErrors: true` so network/API failures surface instead of fabricating data), `api/hooks.ts` provides `useSupportResource` / `useSupportAction` for loading, refetching and mutation state, and `components/DataState.tsx` provides shared loading skeletons, error states with retry and inline error/notice feedback. `useSupportResource` aborts the previous request's `AbortController` before each load, treats aborted requests as non-errors, and clears `data` to `null` on a real failure so stale values never render as current. The active screen is persisted to `sessionStorage` plus the `ai-screen` URL param, so a refresh or direct link reopens the same screen instead of resetting to Overview. The screens are honest about empty and error states: no sample dataset, no fabricated fallback values, and the header/footer show live API status, agent name/version and provider/model from `GET /shell` (or an error with Retry). The legacy `api/contracts.ts`, `api/demo.ts` and `api/production.ts` adapter files and their tests are retained for the older contract suites, but the design screens call `supportApi` directly; `data/mock.ts` has been removed. `isAIResolved()` is unchanged: an AI reply is never treated as resolved.

**Shell and theme.** The window renders its own `AppShell` (grouped sidebar, search palette, notifications, profile chip and a Close button) inside a `.yekis-ai` wrapper. The desktop sidebar can be collapsed from the brand-row hamburger and restored from the top-bar hamburger; below 1024px that top-bar control opens the sidebar as a drawer. `components/theme/ThemeProvider.tsx` adapts the Ops `ThemeContext` into the design's theme context, so the in-window theme toggle drives the console theme and the wrapper's `data-theme` without mutating the document theme or localStorage on its own. Design tokens (`--bg-*`, `--bd-*`, `--tx-*`, `--ac-*`, `--st-*`, `--sh-*`) are declared under `.yekis-ai` in `support.css` (dark base; `.yekis-ai[data-theme="light"]` overrides the same colour tokens), so they cannot leak into the console outside the window. Geometry stays theme-invariant and no border is removed. Status `Badge` is bold coloured text without background pills (repo-wide rule). `MiniSparkline` accepts both object series and plain number arrays so the design's `metricTrend.response` / `csat` sparklines render real paths; `StatCard` adds bottom padding when a sparkline is present so the value/footnote do not collide with it, and chart y-axes use a `left: 44` margin so labels are not clipped. Durations render through `formatDurationMinutes()` (compact minutes/hours/days) so an anomalous backend average never displays as a raw decimal minute value. The design's Tailwind spacing/border utilities only work because the global base reset and element rules in `apps/frontend/src/index.css` live inside `@layer base` (unlayered `* { margin:0; padding:0 }` and `button { border:none; background:none }` rules used to beat Tailwind utilities and collapsed the window's layout); the AI Support Center base rules in `support.css` are likewise in `@layer base`. The Operations Console itself uses the restored scoped `ops-console.css` emerald design (the old `ops-rebrand.css` layer was removed by `e959b1b`); the AI Support Center keeps its own scoped tokens in `features/ai-support/support.css`.

**Pages (in-window navigation):** Overview (health KPIs, conversation volume, resolution split, topic mix, agent performance, knowledge health, escalation queue, recent activity), Conversations, Human Handoff, Analytics, **Question Insights**, Agent Configuration, Knowledge Base, Workflows & Tools, Memory & Context, Testing & Evaluation, Security & Permissions, Activity Logs, Settings. All thirteen are wired to the control-plane API with real filters, forms, confirm dialogs, drawers, toasts, CSV exports, loading/empty/error states and refetching after mutations.

**Question Insights** (`screens/QuestionInsights.tsx`, `GET /insights`) is the loop between real usage and the corpus: it groups the recorded answer turns by normalised question (case-, whitespace- and trailing-punctuation insensitive) and shows asks, distinct members, how many turns cited an article, grounding, the weakest confidence, the articles that answered and the ratings attached to that question. Three tabs — top questions, **not covered** (no article cleared the relevance floor, ranked by how often asked, with a shortcut into the Knowledge Base) and **unhelpful answers** (the prompt, the member's comment and the answer excerpt) — sit under six KPI cards and an intent-coverage table, with a period switcher, client-side text filter, refresh and CSV export. It never changes what the assistant says on its own: every question row offers **Draft article**, which builds a plain-text draft from the recorded questions in a review dialog (editable title, collection and body, with the source questions, their coverage and suggested keywords shown). **Save as draft** stores it with `status: DRAFT` — a status retrieval ignores — and **Save & publish** chunks and indexes it in the same call, so an uncovered question becomes an answerable article in one reviewed step. Question text, comments and answer excerpts are redacted server-side (`redactPii`) before they reach the console. Some actions with no backend capability (bulk conversation actions, saved replies, attachments, AI feedback thumbs, workflow external side effects) are omitted or clearly read-only rather than faked.

**Conversations workspace.** The top-bar `<h1>` is the only page heading for this view; there is no duplicate in-page `PageHeader`. The screen fills `calc(100dvh - 56px)` below the 56px top bar and is no longer capped at 1440px. `support.css` makes the board an inline-size container named `conversation-workspace`. At a container width of 1280px or more the 320px context pane is static and the header shows an icon toggle; below that the pane is hidden, the **Context** button opens a fixed right-aligned sheet with a dismissible backdrop, and the header uses an `xl` split: the 300px inbox rail and thread both show at `xl`, while below it inbox, thread and context alternate as full-width panes. The thread feed and composer share a 780px reading width. The header action group wraps below the title instead of squeezing metadata into one token per line; secondary metadata is single-line and truncates. `Badge` renders bold text without a status dot, unread counts read “N unread” instead of using an avatar bubble, and the shared single-line controls set `py-0` to override the legacy 10px base input padding so compact selects are not clipped. Opening a single-pane conversation scrolls its thread to the latest message.

* **Purpose:** Open the complete AI Support Center control panel in a dedicated full-screen window from the Operations Console, with a visible closing option and no nested console chrome, backed entirely by real persisted data.
* **Files:** `apps/frontend/src/features/ai-support/` (`SupportCenter.tsx`, `support.css`, `api/{controlPlane,hooks,contracts,demo,production}.ts`, `components/DataState.tsx`, `components/Shared.tsx`, `components/layout/{AppShell,Primitives,nav}.tsx`, `components/charts/ChartKit.tsx`, `components/theme/ThemeProvider.tsx`, `screens/*`, `utils/*`), `apps/frontend/src/api/client.ts` (`aiSupportRequest`, staff-path strict errors), `apps/frontend/src/pages/ops/pages/AiSupport.tsx`, `apps/frontend/src/pages/ops/OpsConsole.tsx` (nav intercept, `aiSupportOpen`, `AiSupportWindow`), `apps/frontend/src/pages/ops/opsPerms.ts` (`ai-support` → `support.handle`), `apps/frontend/src/pages/ops/opsNav.ts`.
* **Depends on:** the Operations Console shell/theme (for `ThemeContext` and the nav trigger), the signed-in staff session, and the backend `/api/v1/ai-support` router (`modules/ai-support`).
* **Not in scope:** no `react-router-dom`; no second auth/socket system or separate document theme; no external side-effect execution from the Workflows builder (runs are persisted as `dry_run`).

---

### 3.26 Module: AI Support Control Plane (`apps/backend/src/modules/ai-support/`)

The backend half of the AI Support Center window. A dedicated Express router is mounted at `/api/v1/ai-support` (`app.ts`) and wraps every route with `requireAuth`, lazy idempotent default seeding (`ensureAiSupportDefaults()`) and `requirePermission("support.handle")`; every control-plane write additionally requires `settings.manage`. Errors use `{ error: "VALIDATION_ERROR" | "NOT_FOUND" | "FORBIDDEN", message }`.

**Persistence and defaults.** `prisma/schema.prisma` and migration `20261220110000_ai_support_control_plane` add the dedicated control-plane tables: `AiAgentConfig` (singleton `id = "default"`), `AiAgentConfigVersion`, `AiSetting`, `AiToolSetting`, `AiToolExecution`, `AiWorkflow`, `AiWorkflowRun`, `AiMemoryRecord`, `AiEvalScenario`, `AiEvalRun`, `AiConversationMeta`, `AiApprovalRequest` and `AiInvocation`. `defaults.ts` lazily and idempotently seeds configuration, settings and the built-in retrieval evaluation scenarios; it never fabricates conversations, metrics or activity rows. It no longer seeds the retired generic tool catalogue.

**Agent Configuration honesty.** The Behaviour, Memory and Escalation tabs and the stored-only Model fields (`topP`, `maxSteps`, `retries`) display an explicit “stored only — not enforced” notice, so the console no longer implies those controls change runtime behaviour. Live knowledge scope/staleness/weight controls are enforced by retrieval (see 3.22).

**Tools are read-only and code-declared.** `listToolsWithMetrics()` lists only names in `modules/agent/registry.ts` (currently `account.profile_summary`, `account.verification_status`, `finance.fees.calculate`, `finance.transactions`, `finance.wallet_summary`, `knowledge.search`, `marketplace.contracts`, `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals`, `support.dispute_status`, `support.ticket.prepare`) and merges execution metrics from `AiToolExecution`. Legacy `AiToolSetting` rows (SSO, CRM, billing, webhooks) do not grant a capability, are not returned or counted, and the arbitrary create/update/delete tool routes were removed. `GET /agent-tools` returns the registry tools; each is read-only and enabled by code. Workflow runs remain labelled dry runs. Knowledge `scopeRules`, `collectionScopes` and `collectionWeights` are enforced by `modules/ai/retrieval.ts` on the next retrieval; uploaded documents are embedded best-effort after upload/reindex when configured (otherwise included lexically in all modes), and archived document ids are filtered from lexical and vector candidates. `updateKnowledgeSettings` validates scope booleans and positive numeric weights.

**Module files.** `runtime.ts` reads `AiAgentConfig` on each AI call so the fields the runtime actually consumes (instructions, behavior instructions, policy, tone, provider/model, temperature, token cap, timeout, top-k, confidence threshold and enabled) apply without a restart; it does not make the stored but unread controls real. `recordInvocation()` writes best-effort `AiInvocation` telemetry consumed by Analytics, Testing and Logs; `answer` is stored as a 500-character excerpt. `telemetryRetention.ts` (driven by the daily `ai-telemetry-retention` worker) deletes invocations older than `AI_TELEMETRY_RETENTION_DAYS` (default 30) and records `AI_TELEMETRY_PURGED` with counts only. `conversations.ts` reads/writes the existing `Conversation`/`ChatMessage` `SUPPORT` threads plus `AiConversationMeta` for status, priority, assignment, tags, summary and escalation/handoff actions (`/handoff`, claim-next, assign, resolve, notes). `analytics.ts` derives Overview, Analytics and CSV exports from real conversations, ledger and AI telemetry. `insights.ts` derives Question Insights from the same `AiInvocation` answer rows and `AiAssistantFeedback` ratings: normalised question grouping, coverage/grounding/confidence rates per question, intent coverage, the not-covered list and the unhelpful-feedback list, all PII-redacted and capped at 5,000 turns per window; its aggregation helpers are pure and unit-tested in `tests/ai-support-insights.unit.test.ts`. `knowledgeDraft.ts` closes the loop: it turns one or more recorded questions into a `KnowledgeDocument` with `status: "DRAFT"`, `sourceType: "draft"` and `sourceRef: "ai-support:insights"` — no chunks, so `searchUploadedKnowledge` (which reads only `INDEXED`/`PROCESSING`) cannot retrieve it — carrying the provenance of the questions it was written from. The body is plain text (`toPlainText`), `serializeDocument` reports the new `draft` status instead of pretending it is indexed, and `POST /knowledge/drafts/:id/publish` is the only way in: it re-chunks through the existing `reindexDocument`, starts the best-effort embedding pass and audits `AI_SUPPORT_KNOWLEDGE_DRAFT_PUBLISHED`. Only a `DRAFT` row can be published, so a live article is never re-chunked behind a staff member's back (`tests/ai-support-knowledge-draft.unit.test.ts`). `agent.ts` serves agent configuration/versions and the code-registry-backed read-only tool listing, plus knowledge list/diagnostics/settings/upload/document/reindex/retrieval-test/collection-scope over the existing `KnowledgeDocument`/`KnowledgeChunk` corpus and `ai.retrieval` helpers. `workflows.ts` validates and versions workflow definitions and persists runs with `output.mode = "dry_run"` (no external side-effect executor). `memory.ts` derives sessions from `SUPPORT` conversations, manages `AiMemoryRecord` rows and writes erasure requests to `memory.settings.erasureRequests`; a completed erasure also deletes that user's/conversation's `AiInvocation` rows and reports `telemetryRemoved`; the assistant does not read these records. `testing.ts` manages scenarios and executes real assistant calls to persist `AiEvalRun` results, suite runs, model/version comparison inputs and runs. `security.ts` manages approval policy, auth settings, service accounts (tokens stored only as SHA-256 hashes; plaintext returned once on creation), human approval requests/decisions, security events and staff invites. `logs.ts` unifies activity across control-plane records with filters and CSV exports. `settings.ts` stores workspace settings/integrations in `settings.workspace` (`AiSetting`) and exposes monitoring/reset/integration CRUD. Frontend integration is documented in 3.25.

---

### 3.27 Module: Yekis AI Agent (`apps/backend/src/modules/agent/`)

* **Purpose:** the first bounded, tool-using agent layer on top of the grounded assistant. It classifies a member question deterministically, executes a small allow-list of code-registered read-only tools with the authenticated actor, returns typed evidence with deterministic answers, and leaves policy questions to the existing grounded assistant. No write tool, model-chosen plan or Telegram adapter exists in this release.
* **Owns:** `/api/v1/agent/tools` and `/api/v1/agent/turn`; registered tool names; `AiToolExecution` rows and `AI_AGENT_TOOL_INVOKED` audit events (with `AI_AGENT_TURN_COMPLETED` / `_FAILED` / `AI_AGENT_BUDGET_DENIED` turn events); `AiInvocation` telemetry for delegated policy answers.
* **Files:**
  * `registry.ts` — the single source of truth: `account.profile_summary`, `account.verification_status`, `finance.fees.calculate`, `finance.transactions`, `finance.wallet_summary`, `knowledge.search`, `marketplace.contracts`, `marketplace.gigs`, `marketplace.job_orders`, `marketplace.jobs`, `marketplace.proposals`, `support.dispute_status`, `support.ticket.prepare`. All thirteen are read-only; an `AiToolSetting` database row cannot add or enable a tool. `listAgentToolDescriptors()` powers `GET /api/v1/agent/tools` and the AI Support Center tool view.
  * `router.ts` — deterministic router. Wallet-balance wording → `wallet_summary`; contract/milestone-status wording → `marketplace.contracts`; verification/KYC-status wording → `account.verification_status`; fee wording with an ETB amount → `fee_calculation` (amount parsed to integer minor units, capped); fee-calculation wording without an amount → one focused `fee_clarification`; explicit support-ticket wording (not a how-to question) → `support_ticket`; wallet-transaction wording → `transactions`; own-gig wording → `gigs`; own gig-order wording (buyer or seller) → `gig_orders`; own job-posting wording → `jobs`; own submitted-proposal wording → `proposals`; own dispute/stage wording → `dispute_status`; everything else → the existing grounded `policy` answer. The gig-order and proposal checks run before the broader gig/job checks so `my gig orders` and `my job proposals` reach the right tool. Deterministic high-risk reports (missing money/payout, locked account, active dispute, fraud/unauthorised access, self-harm, repeated failure or an explicit privileged-action request) on the policy path attach an escalation ticket preview via `escalation.ts`. How-to questions such as `how do I top up my wallet?`, `how do contracts work?` or `what is a dispute?` stay policy.
  * `executor.ts` — the one execution boundary. Looks up the code registry only, validates arguments and output with Zod, injects the authenticated `AgentActor` (there is no `userId` argument a model could supply), imposes a per-tool timeout, records `AiToolExecution` with only an argument hash/field names/evidence count (no raw member values) and audits `AI_AGENT_TOOL_INVOKED`. Unknown/malformed calls fail closed.
  * `tools/knowledge.ts` — public policy/FAQ retrieval through `searchKnowledgeForAssistant`; returns citation evidence only.
  * `tools/finance.ts` — `finance.fees.calculate` calls `calculateFees()`/`getEscrowFeeConfig()` (pure, deterministic minor-unit arithmetic; withholding currently not in force); `finance.wallet_summary` calls `getWalletSummary(actor.userId)` (self only); `finance.transactions` calls `getUserTransactionMovements(actor.userId)` and returns only date/direction/amount/category/status/paymentRail/contractTitle/milestoneTitle — no counterparties, references, account identifiers or descriptions.
  * `tools/marketplace.ts` — `marketplace.contracts` calls `listContractsForUser(actor.userId, limit)` (party-scoped in `modules/contracts/contractRead.service.ts`; excludes counterparty names, reviews, email, document paths and free-text contract content) and returns recent contracts with milestone amount, escrow state, due date and signed state. `marketplace.gigs` calls `listGigSummaries()` (seller's own gigs: status, category, package prices, rating and order count); `marketplace.job_orders` calls `listGigOrderSummaries()` (orders placed as buyer or received as seller: status, escrow state, total, dates, revision state, dispute/review presence); `marketplace.jobs` calls `listJobSummariesForClient()` (own postings: status, category, budget range, deadline, proposal count, contract presence); `marketplace.proposals` calls `listProposalSummariesForFreelancer()` (own proposals: status, quoted amount, estimated days, job status, contract presence). The three new read services (`modules/gigs/gigRead.service.ts`, `modules/jobs/jobRead.service.ts`, `modules/disputes/disputeRead.service.ts`) re-apply the member ownership predicates and select no descriptions, cover letters, requirement answers, milestone breakdowns, attachments, counterparty identities, evidence or free text.
  * `escalation.ts` — deterministic first-person/strong-symptom triggers (missing money, failed payout, locked/suspended account, active dispute, fraud/unauthorised access, self-harm, repeated failed troubleshooting) plus explicit privileged-action requests; excluded for how-to questions. A triggered policy answer gets the normal grounded reply plus an editable, confirm-required ticket preview.
  * `tools/support.ts` — `support.ticket.prepare` calls the pure `buildTicketPreview()` (no writes, no confirmation issue) and returns the editable subject/body/category/urgency. `support.dispute_status` calls `listDisputeSummariesForUser()` (party-scoped: contract job title or gig title, category, stage, negotiation/mediation deadline, outcome, mediator presence) and never selects the description, statements, evidence files, mediator notes or award reference.
  * `tickets.ts` + `ticketPreview.ts` — the confirmed ticket path. `ticketPreview.ts` derives/infer-normalizes the preview and hashes exact subject/body/category; `tickets.ts` issues and atomically consumes one-time Redis confirmations bound to the authenticated user + optional session + tool + preview hash (`AGENT_TICKET_CONFIRMATION_TTL_MINUTES`, default 10), rejects changed previews (`PREVIEW_CHANGED`), fails closed on Redis errors, stores a 24h replay idempotency record after success, and on a valid confirmation calls the existing `createConversation()` and `sendMessage()` with `origin: "AI_PREPARED_CONFIRMED"`, tags the `AiConversationMeta` row `ai-prepared`, and audits `AI_AGENT_CONFIRMATION_ISSUED` / `AI_AGENT_CONFIRMATION_CONSUMED` / `AI_SUPPORT_TICKET_CREATED`. `POST /api/v1/agent/tickets/preview` and `/tickets/confirm` expose this; `/turn` never creates a ticket.
  * `tools/account.ts` — `account.profile_summary` reads only the caller's own non-identifying profile facts (completeness, availability, visibility, primary skill, rating, job counts; no email/phone/identity documents) through Prisma; `account.verification_status` calls `getKycStatus(actor.userId)` (now in `modules/kyc/kycStatus.service.ts`, re-exported by `kyc.service.ts`; only prisma + status mapping, no upload/Fayda/PEP client dependencies) and returns tier/status/document types/review metadata, never document images or numbers.
  * `service.ts` — turn orchestration. Wallet, fee, transactions, contract, verification, profile, gig, gig-order, job, proposal and dispute flows are composed from tool evidence in deterministic templates (no member facts go to a hosted model); support-ticket requests call `support.ticket.prepare` and return `status: "confirmation_required"` with the issued preview; high-risk policy answers attach the same preview as an escalation offer; citation/evidence objects preserve `sourceType`/`sourceRef`/`version`/`updatedAt`; any tool failure or validation error becomes a safe `limited` response. `formatEtbMinor` formats integer minor units. Policy questions delegate to `generateAssistantAnswer`, inheriting its data-policy gate, PII redaction, output scan and deterministic fallback.
  * `agent.routes.ts` — `requireAuth`; strict turn input (`question` 3–600 chars, optional `view`/`conversationId`/`sessionId` UUID); per-user/conversation `consumeAiBudget` (429 `AI_BUDGET_EXCEEDED` with `Retry-After`); audited turn completion/failure; `GET /tools` lists descriptors; `POST /session/reset` clears the caller's session.
  * `session.ts` — the short-lived Redis session for the platform-wide agent (PR-5). Key `agent:session:web:<userId>:<sessionId>`, sliding TTL `AGENT_SESSION_TTL_MINUTES` (default 30). Stores only the last six text turns (500 chars each), `lastIntent` and a pending `fee_amount` marker — never tool results, raw records, evidence facts or provider keys. A load/save failure is logged and degrades to stateless turns. A pending fee marker lets the next bare-amount turn (`10,000`) complete the calculation without repeating “fees”; the stored `lastIntent` also lets a fee follow-up like `what about 20,000?` reuse the fee intent; `clearAgentSession()` backs New chat.
* **Response contract:** `{ status: "answered" | "clarification" | "limited" | "refused", answer, steps, relatedQuestions, confidence, grounded, answeredBy: "ai" | "knowledge" | "deterministic", intent, evidence: [{ ref, type: "policy" | "account" | "calculation" | ..., key, title, facts, asOf?, articleId? }], sources, toolsUsed, actionTypes, limitations, clarification?, asOf? }`.
* **Extraction:** the inline wallet read was moved to `modules/escrow/wallet.service.ts` (`getWalletSummary`), and the existing `/api/v1/escrow/wallet` route now calls it. Both the route and the agent use the same pending-topup/payout arithmetic.
* **Website panel:** `YekisBotAssistant.tsx` calls `POST /api/v1/agent/turn` first; when the agent endpoint is unavailable (e.g. an older backend) it falls back to the legacy `POST /api/v1/ai/ask`. An agent 429 is surfaced instead of retried. The panel renders typed evidence titles under "Grounded in", shows per-answer limitations, labels deterministic answers via the four-language `recordsMode` copy, and preserves the existing policy-answer display and feedback path. Legacy answers are mapped to the same evidence shape client-side. It keeps the returned `sessionId` in per-tab `sessionStorage` (key `yekis-bot-session-id`) for follow-up turns and offers **New chat**, which clears the in-memory conversation, removes the stored id and calls `POST /api/v1/agent/session/reset` for the previous session. When a ticket preview is returned it renders an editable subject/details/category card with **Confirm and create ticket** and **Cancel**; confirmation refreshes the preview via `/tickets/preview` and then calls `/tickets/confirm` so edits are bound to a new preview hash. Legacy fallback answers stay usable but are stateless.
* **Confirmed write built in PR-6:** `POST /api/v1/agent/tickets/preview` + `/tickets/confirm` create a `SUPPORT` conversation only after the member confirms the exact preview; this is the only agent write.
* **Not in this release:** model-chosen tool plans, member-data model composition (facts stay server-side deterministic), any other write tool (money, KYC, disputes, roles, records), long-term memory or Postgres-backed sessions, pronoun-resolution beyond the pending fee amount, Telegram, thread-context tools, document processing.

---

## 4. Cross-Cutting Concerns

### 4.1 Authentication & Permission Enforcement Model

The API enforces security through a tiered middleware hierarchy:

```mermaid
flowchart TD
    Req["Incoming HTTP Request"] --> AuthMid["requireAuth\n(Verifies Bearer JWT)"]
    AuthMid --> UserCheck{"User Suspended?"}
    UserCheck -- Yes --> SusErr["HTTP 403 FORBIDDEN (ACCOUNT_SUSPENDED)"]
    UserCheck -- No --> GateRouter{"Route Gate Type"}
    
    GateRouter -- Staff Route --> StaffMid["requirePermission(key) / requireStaffRole(role)\n(Matrix & User.staffRole DB check)"]
    GateRouter -- KYC-Gated Route --> KycMid["requireKycVerified(tier)\n(Tier 1 for Jobs/Proposals/Withdrawal under the MVP policy)"]
    GateRouter -- Standard Authed Route --> Handler["Execute Route Handler"]

    StaffMid -- Not Staff --> StaffErr["HTTP 403 FORBIDDEN (STAFF_ONLY)"]
    StaffMid -- Authorized --> Handler

    KycMid -- KYC Incomplete --> KycErr["HTTP 403 FORBIDDEN (KYC_REQUIRED)"]
    KycMid -- Verified --> Handler
```

### 4.2 Audit Logging & Append-Only AML Guarantee

* **Implementation:** `apps/backend/src/lib/audit.ts` (`recordAuditEvent`).
* **Guarantee:** Application code only executes `prisma.auditLog.create()`.
* **Database-Level Enforcement:** Per `apps/backend/prisma/README.md`, PostgreSQL database roles in production environments must execute:
  ```sql
  REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "AuditLog" FROM yekis_api_user;
  ```
  This guarantees that even a compromised backend process cannot alter or purge the 10-year AML audit trail.

#### Retention: every row carries its own expiry

`AuditLog.retentionUntil` is **NOT NULL** and is stamped at write time as
`createdAt + AUDIT_RETENTION_YEARS` (default **10 years**, `env.ts`). An audit
row without a defined expiry is exactly the ambiguity the retention
requirement exists to remove, so the column is required rather than optional.

The purge runs through the `SECURITY DEFINER` function
`purge_expired_audit_logs(batch_size)` (migration
`20261110120000_audit_log_retention`). The application role is granted
`EXECUTE` on the function and holds **no `DELETE` privilege on the table** —
so "the app cannot delete audit rows" survives the purge. The app can ask for
an expired row to be removed; it cannot remove a live one, and it cannot
alter the rule.

The function deletes a row only when **both** its stamp has expired **and** it
is at least ten years old. That second condition lives in SQL on purpose: a
misconfigured `AUDIT_RETENTION_YEARS` must not be able to shorten a statutory
retention obligation.

The `audit-purge` BullMQ worker runs the function daily at 05:00, in bounded
batches, and **audits itself** — every run that removes anything writes an
`AUDIT_LOG_PURGE` row saying how many rows went and when. The record of the
record's destruction survives the destruction.

#### What every row carries

`actorRole`, `action` (defaults to `eventType`), `previousState`, `newState`,
`amountMinor`, `requestId` (the pino-http request id), `ipAddress`, and
`retentionUntil`. Every financial, compliance and administrative transition
writes one.

### 4.3 Background Processing & Worker Registry

BullMQ manages dedicated Redis queues. The workers below are the ones with bookkeeping of their own; `ARCHITECTURE.md` carries the complete queue table, including `telegram-broadcasts`.

| Queue Name | Worker File | Schedule / Trigger | Action | Cancellation Rule |
|---|---|---|---|---|
| `auto-release` | `autoRelease.handler.ts` + `autoRelease.worker.ts` | Scheduled with a 24-hour (warn) and 7-day (release) delay upon milestone delivery submission | Warns client 24 h before the deadline; auto-releases escrow to the freelancer at day 7 | Job is marked stale & skipped if the milestone leaves `SUBMITTED_FOR_REVIEW` (e.g. accepted or disputed) or if the contract is still inside its cooling-off window |
| `gig-auto-release` | `gigAutoRelease.handler.ts` + `gigAutoRelease.worker.ts` | Same pattern for gig orders | Auto-releases a gig escrow when the review window elapses | Cancelled when a revision is requested or a gig dispute is raised |
| `kyc-refresh` | `kycRefresh.worker.ts` | Cron `0 3 * * *` (Daily at 03:00 UTC) | Sweeps verified KYC records where `nextReviewDueAt <= now()` and sets `periodicReviewPending = true`, notifying the user | N/A (Recurring idempotent sweep) |
| `notifications` | `notification.worker.ts` | Event-triggered by domain modules (`escrow-funded`, `dispute-raised`, `security-breach`, etc.) | Persists the in-app record first, then pushes over the socket, fans out to SMS (critical types), email (except `EMAIL_EXEMPT_NOTIFICATION_TYPES`) and Telegram, and attempts Web Push; `pushSentAt` is stamped only when a browser accepted the push. Five jobs run concurrently and each push socket is capped at 8 s, so a dead device cannot stall later bells | N/A (Immediate execution) |
| `review-reveal` | `reviewReveal.handler.ts` + `reviewReveal.worker.ts` | Recurring sweep / 14-day delay | Reveals blind contract reviews (and any legacy blind gig reviews) older than 14 days and recalculates `ratingAverage`, `ratingCount`, and `ratingBayesianScore` via `recalculateUserRating()` (plus `recalculateGigRating()`) | Skipped if already revealed by mutual contract review submission or immediate gig-review reveal |
| `featured-refresh` | `featuredRefresh.worker.ts` | Recurring schedule | Recalculates candidate pools and updates featured carousel rankings | N/A (Recurring sweep) |
| `payment-reconcile` | `paymentReconcile.worker.ts` | Cron every 10 minutes | Polls the provider's status API for transactions stuck in `PENDING` past the stale window and replays them through the same idempotent webhook handler | Gives up after the configured window, leaving the transaction `PENDING` for manual review |
| `tms-scan` | `tmsScan.worker.ts` | Cron every 15 minutes | Runs the AML rule engine (structuring, round amounts, velocity) and sweeps STR filing SLAs | N/A (Recurring sweep) |
| `withholding-remittance` | `withholdingRemittance.worker.ts` | Cron `0 23 1 * *` (23:00 UTC on the 1st = 02:00 EAT on the 2nd) | Computes the prior month's ERA withholding from `PlatformFeeCredit` | N/A — the report is idempotent per `periodMonth`; **filing is a human step** |
| `audit-purge` | `auditPurge.worker.ts` | Cron `0 5 * * *` (Daily at 05:00 UTC) | Deletes audit rows past their retention stamp **and** past the hard ten-year floor, in bounded batches, and audits the purge itself | N/A (Recurring sweep) |
| `push-reminders` | `pushReminders.worker.ts` | Cron `*/10 * * * *` | Revisits unread notifications whose first push is older than `PUSH_REMINDER_COOLDOWN_MINUTES` and sends **one digest per user** (`tag: yk-unread-digest`) up to `PUSH_REMINDER_MAX_COUNT`; `0` disables it | Sends no new Notification row; skips the scan when VAPID is unconfigured and only considers accounts with a registered subscription, so 200 stale rows cannot starve newer reminders |
| `chat-reminders` | `chatReminder.worker.ts` | Cron `*/5 * * * *` | The only chat email: finds the conversations a member left unanswered past `CHAT_EMAIL_REMINDER_AFTER_MINUTES`, at most `CHAT_EMAIL_REMINDER_MAX_COUNT` times each with `CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES` between attempts (`0` disables chat email), and sends **one email per member per scan** | Creates no Notification row and no push; `ChatEmailReminder` stops the same unanswered message being emailed twice, and reading or replying deletes the row |
| `lifecycle` | `lifecycle.worker.ts` | Two jobs: `lifecycle-scan` on `LIFECYCLE_SCAN_CRON` (default `15 1 * * *`, daily at 01:15 UTC) and `lifecycle-dispatch` on `LIFECYCLE_DISPATCH_CRON` (default `*/15 * * * *`) | **Scan:** cursor-pages eligible members and upserts one derived `UserLifecycle` row per `(userId, role)` from event recency and existing marketplace facts. **Dispatch:** selects the lifecycle messages that are due and applies the gates in order (dedupe → mute/preference → channel → cap/sunset → quiet hours) before writing a `MessageSend` row and calling the channel | The scan sends nothing. The dispatch is the only lifecycle sender and it is off unless `LIFECYCLE_MESSAGING_ENABLED=true`; transactional mail is never gated by that flag. Both skip staff, demo/test, guest, suspended and erased accounts, and a per-row failure is logged without aborting the run |
| `engagement-retention` | `engagementRetention.worker.ts` | Cron `30 4 * * *` (daily at 04:30 UTC) | Deletes `EngagementEvent` rows older than `ENGAGEMENT_EVENT_RETENTION_MONTHS` (default 13) | Does not delete `UserLifecycle`, `MessageSend` or compliance/audit records |
| `publishing` | `publishing.worker.ts` | Event-triggered by `createJob()` (a brief is created as `OPEN`); gig moderation does not trigger it | Posts the rendered brief announcement once in each configured channel plus `PUBLISHING_JOB_CHAT_ID`; concurrency 1, one 429 retry per target, every other failure counted and the run continues | Nothing is queued while `PUBLISH_CHANNEL_ANNOUNCEMENTS`/`PUBLISHING_ENABLED` is off or no target is configured; the worker reloads the row and skips a brief that is no longer `OPEN` |
| `proof-stats` | `proofStats.worker.ts` | Cron `PROOF_STATS_SNAPSHOT_CRON` (default `45 2 * * *`, daily at 02:45 UTC) | Computes the publishable platform statistics from the double-entry ledger and upserts one dated `ProofStatSnapshot` row per statistic (one row per statistic per day) | Publishes nothing itself and touches no member record; the thresholds are applied on the read side |

The worker body for `auto-release` lives in `autoRelease.handler.ts` so the
test suite can drive the release path without standing up a live BullMQ
consumer.

---

## 5. The End-to-End Trust Loop

The following sequence diagram traces the complete lifecycle of a job—from user registration and tiered KYC verification through proposal acceptance, dual contract signing, wallet-first escrow locking, delivery submission, client approval, fee/withholding deduction, and Tier 1 freelancer withdrawal (including the dispute branch).

```mermaid
sequenceDiagram
    autonumber
    actor Client
    actor Freelancer
    participant API as Yekis API Gateway
    participant ContractMod as Contracts Module
    participant EscrowMod as Escrow & Ledger
    participant Queue as BullMQ Workers
    participant Staff as Compliance Staff

    %% Registration & KYC
    Note over Client,Freelancer: Phase 1: Onboarding & KYC Gate
    Client->>API: POST /api/v1/auth/register (Age >= 18, Consents)
    Freelancer->>API: POST /api/v1/auth/register (Age >= 18, Consents)
    Client->>API: POST /api/v1/kyc/submit-tier1 (ID & Address)
    Freelancer->>API: POST /api/v1/kyc/submit-tier1 (ID & Address)
    Staff->>API: POST /api/v1/kyc/admin/review/:id (VERIFIED) -> Both Tier 1

    %% Top-up
    Note over Client: Phase 2: Client Wallet Pre-Funding
    Client->>API: POST /api/v1/wallet/topups (Upload Telebirr/CBE Bank Receipt)
    Staff->>API: POST /api/v1/wallet/topups/admin/:id/decision (APPROVED)
    Note over EscrowMod: Client Wallet credited balanceMinor

    %% Job & Proposal
    Note over Client,Freelancer: Phase 3: Procurement & Proposal Acceptance
    Client->>API: POST /api/v1/jobs (Create Job with Proposed Milestones)
    Freelancer->>API: POST /api/v1/jobs/:id/proposals (Submit Bid & Milestones)
    Client->>API: POST /api/v1/jobs/proposals/:id/decision (ACCEPTED)
    API->>ContractMod: Generate Service Agreement PDF + Create Contract Record

    %% Signing & Escrow Lock
    Note over Client,Freelancer: Phase 4: Legal Execution & Escrow Lock
    Client->>API: POST /api/v1/contracts/:id/accept (Sign Agreement)
    Freelancer->>API: POST /api/v1/contracts/:id/accept (Sign Agreement)
    Note over ContractMod: Contract is FULLY EXECUTED
    ContractMod->>EscrowMod: Auto-Debit Client Wallet for Total Milestone Charge (no client surcharge)
    EscrowMod-->>ContractMod: Milestone State -> ESCROW_HELD
    API->>Freelancer: Notification: Escrow Locked. Work can begin!

    %% Work & Delivery
    Note over Freelancer,Client: Phase 5: Work, Delivery & Auto-Release Window
    Freelancer->>API: POST /api/v1/escrow/milestones/:id/submit { deliverableUrl }
    Note over EscrowMod: Milestone -> SUBMITTED_FOR_REVIEW
    EscrowMod->>Queue: Schedule 7-Day Auto-Release Job

    %% Acceptance or Dispute Branch
    alt Happy Path: Client Approves Work
        Client->>API: POST /api/v1/escrow/milestones/:id/accept
        Note over EscrowMod: Calculates 7% Platform Fee + 0.5% Provider Fee (Withholding Tax held at 0%)<br/>Credits 92.5% Net Earnings to Freelancer Wallet<br/>Milestone State -> RELEASED
    else Dispute Branch: Client Raises Dispute
        Client->>API: POST /api/v1/disputes (Dispute Category & Description)
        Note over EscrowMod: Milestone State -> DISPUTED (Escrow Frozen)
        Staff->>API: POST /api/v1/disputes/admin/:id/resolve (Mediation Outcome: PARTIAL_SPLIT)
        Note over EscrowMod: Credits Freelancer Share to Freelancer Wallet<br/>Refunds Remainder to Client Wallet<br/>Milestone State -> PARTIAL_REFUND
    end

    %% Withdrawal
    Note over Freelancer: Phase 6: Tier 1 Verification & Withdrawal
    Freelancer->>API: POST /api/v1/kyc/upgrade-tier2 (Submit TIN / Business Reg)
    Staff->>API: POST /api/v1/kyc/admin/review/:id (VERIFIED -> Tier 2)
    Freelancer->>API: POST /api/v1/escrow/wallet/withdraw (Amount, Provider, Phone)
    Note over EscrowMod: Runs TMS Wallet-Mismatch Check<br/>Debits Freelancer Wallet<br/>Initiates Provider Payout [STUBBED]
```

---

## 6. Master Relationship & Dependency Diagram

This directed graph illustrates the module-level import dependencies across `apps/backend/src/modules/`.

```mermaid
graph TD
    subgraph CoreLibs["Core Libraries (apps/backend/src/lib/)"]
        PrismaLib["prisma.ts"]
        AuditLib["audit.ts"]
        ObjectStoreLib["objectStore.ts"]
        RedisLib["redis.ts"]
        LoggerLib["logger.ts"]
    end

    subgraph QueuePkg["Queue & Workers (apps/backend/src/queue/)"]
        QueuesDef["queues.ts"]
        Workers["Queue Workers"]
    end

    subgraph Modules["Domain Modules (apps/backend/src/modules/)"]
        AuthM["auth/"]
        KycM["kyc/"]
        JobM["jobs/"]
        ContractM["contracts/"]
        EscrowM["escrow/"]
        TopUpM["topups/"]
        DisputeM["disputes/"]
        TmsM["tms/"]
        NotifM["notifications/"]
        ChatM["chat/"]
        ProfileM["profiles/"]
        SkillM["skills/"]
        ReviewM["reviews/"]
        FeatM["featured/"]
        PortM["portfolio/"]
        BotM["bot/"]
    end

    %% Core Lib Dependencies
    Modules --> PrismaLib
    Modules --> AuditLib
    Modules --> LoggerLib
    KycM --> ObjectStoreLib
    TopUpM --> ObjectStoreLib
    ChatM --> ObjectStoreLib
    ContractM --> ObjectStoreLib
    QueuesDef --> RedisLib
    Workers --> RedisLib

    %% Inter-Module Dependencies
    ContractM --> EscrowM
    EscrowM --> TmsM
    TopUpM --> TmsM
    DisputeM --> EscrowM
    JobM --> ContractM
    ReviewM --> ProfileM
    FeatM --> ProfileM
    NotifM --> BotM

    %% Queue Dependencies
    ContractM --> QueuesDef
    EscrowM --> QueuesDef
    DisputeM --> QueuesDef
    Workers --> EscrowM
    Workers --> NotifM
    Workers --> FeatM
    Workers --> ReviewM

    style CoreLibs fill:#f9f,stroke:#333,stroke-width:1px
    style QueuePkg fill:#bbf,stroke:#333,stroke-width:1px
```

### Analysis of Inter-Module Coupling
* **Circular Dependency Check:** The dependency graph is acyclic. `ContractM` imports fee calculation and types from `EscrowM`, but `EscrowM` relies only on `ContractM` service interfaces via loose linkage or direct checks without importing `contracts.routes.ts`.
* **Coupling Note:** `EscrowM` calls `tms.service.ts` directly for inline AML checks (`runPostFundingChecks`, `checkWalletMismatch`, `runPassThroughCheck`).

---

## 7. Known Inconsistencies, Stubs & Gaps

### 7.1 Duplicate Module Implementations

1. **Dispute Module Duplication:**
   * **Active Mounted Route:** `apps/backend/src/modules/disputes/dispute.routes.ts` & `dispute.service.ts` (Mounted in `app.ts` at `/api/v1/disputes`). Enforces authentication, Zod validation, staff RBAC, and milestone-level dispute resolution.
   * **Legacy Dead Code:** `apps/backend/src/modules/disputes/disputes.routes.ts` & `disputes.service.ts` (Plural naming). Contains unauthenticated contract-level dispute stubs. Should be deprecated and removed.
2. **Top-Up Module Duplication:**
   * **Active Mounted Route:** `apps/backend/src/modules/topups/topup.routes.ts` & `topup.service.ts` (Mounted in `app.ts` at `/api/v1/wallet/topups`). Uses `@marketplace/schemas` contracts (`SubmitTopUpInput`, `TopUpReviewDecisionInput`).
   * **Legacy Dead Code:** `apps/backend/src/modules/escrow/topup.routes.ts` & `escrow/topup.service.ts`. Contains an unmounted version with divergent payload field names (`amountEtb`, `senderName`, `senderReference`).

### 7.2 Integration Stubs Matrix

| Integration / External Dependency | Code Location | Current Implementation Status | Production Blocker / Pending Requirement |
|---|---|---|---|
| **Fayda National ID Verification** | `apps/backend/src/modules/kyc/fayda.client.ts` | `[STUBBED — pending NID API Approval]` Deterministic mock returning fake biometric IDs (`mock-biometric-<docNumber>`). | Formal application and production API contract approval with the Ethiopian National ID Program (NIDP). |
| **PEP / Sanctions Screening** | `apps/backend/src/modules/kyc/pep.client.ts` | `[STUBBED — pending Vendor Selection]` Local in-memory set matching `"test flagged person"`. | Procurement and integration of a commercial AML/PEP watchlist provider (e.g., ComplyAdvantage, World-Check). |
| **CBE Birr C2B Gateway** | `apps/backend/src/modules/escrow/providers/cbe.client.ts` | `[STUBBED — pending CBE API Publication]` Mock transaction ID generator returning `redirectUrl: null`. | Commercial agreement with Commercial Bank of Ethiopia (CBE) for API credentials or manual reconciliation protocol. |
| ~~**Chapa Payment Aggregator**~~ | — | **REMOVED.** Chapa was deleted from the approved payment architecture (PAY-002; migration `20260826090000_tms_rules_and_chapa_removal`). No adapter, no enum member, no webhook route. | Nothing — it is not coming back without a new product decision. |
| **Provider Payouts (B2C / Withdrawal)** | `apps/backend/src/modules/escrow/providers/telebirr.client.ts` | **Live.** `initiateDisbursement()` (line 449) is implemented and is what `withdrawFromWallet()` calls. A confirmed disbursement posts the balanced ledger journal in the same transaction as the payout confirmation; an immediate provider refusal rolls the wallet debit back. | Production Telebirr merchant credentials and a funded disbursement balance. CBE B2C remains unwired. |
| **SMS Delivery** | `apps/backend/src/modules/notifications/sms.client.ts` | **Live, provider-selectable.** `sendSms()` picks SMSEthiopia (paid aggregator, `KEY` header) when its key is set, otherwise the first configured free Android-phone gateway: textbee, SMSGate or httpSMS. `SMS_PROVIDER` forces one. Every provider is treated as unconfirmed unless its response body explicitly confirms acceptance, so a `200` alone never marks a code delivered. With none configured it logs and returns `not_configured`, and `requestPhoneCode` falls through to Telegram. | Nothing for the free gateways beyond an Android phone with a SIM and the vendor app signed in; SMSEthiopia needs a funded account. |
| **OpenSearch** | `apps/backend/src/modules/search/searchIndex.service.ts` | Live but **unauthenticated**, with a Postgres fallback. The `yekis-jobs` index is written and never read; gig edits and job status changes are never re-indexed; there is no reindex path and no document deletion. | An authenticated cluster, an explicit index mapping, and a reindex/backfill job. |
| **ERCA / ERA automated remittance** | `apps/backend/src/modules/finance/finance.service.ts` | The report is **computed** monthly and a human files it; the ERA reference is recorded afterwards. | ERA offers no machine-readable API. The filing stays a human obligation. |

### 7.3 Where the Known Gaps Live

Each gap is documented **next to the code it belongs to**, so a reader who opens a module section finds its own limitations rather than a distant list:

| Gap | Documented in |
|---|---|
| Gig orders post no double-entry journal; no duplicate-order protection; the gig dispute settlement is not transactional; no client-side gig dispute UI; `Gig.viewCount` / `autoAcceptOrders` / `GigOrder.deliverableHash` are stored and never read | §3.13 |
| `auditLedgerIntegrity()` cannot see a missing flow; the three definitions of "escrow held" disagree; gig money bypasses the ledger; the VAT alert fires at most once ever | §3.14 |
| CBE and M-Pesa throw; the `PaymentProvider` enum keeps inert `CHAPA`/`M_PESA` members | §3.15, and the note under §2.2 |
| Only `SUPER_ADMIN`/`ADMIN` can release or hold escrow; five console actions call endpoints that do not exist; the frontend/backend permission mismatches | §3.16, §8.8 |
| The retained-field list for erasure is not counsel-reviewed; object lock would block erasure deletes | §3.17, `docs/COMPLIANCE_BLOCKERS.md` #8 |
| Job search never uses OpenSearch; gig edits go stale in the index; no reindex path | §3.18 |
| The audit retention stamp and the purge that enforces it | §4.2 |
| Five ops console actions 404; the fallback matrix drifts from the server's; orphaned mock data | §8.8 |
| ~1,974 hardcoded JSX literals (1,296 in the 106 files that never import the i18n module); registration rejects `om`/`ti`; the bot collapses the language to am/en; no RTL | §8.9, §9.17 |
| No offline queue for socket events; the client ping is a no-op; guest sockets cannot connect | §8.10 |

---

## 10. Glossary

* **AACCSA:** Addis Ababa Chamber of Commerce and Sectoral Associations. The designated arbitration authority for Stage 4 legal dispute escalation.
* **Auto-Release Window:** A configurable 7-day period (`AUTO_RELEASE_WINDOW_DAYS = 7`) starting upon freelancer deliverable submission, after which escrowed funds automatically release to the freelancer if the client takes no action.
* **Bayesian Rating Score:** A weighted rating average that incorporates platform-wide prior means ($m = 4.5, C = 5$) to prevent new accounts with a single 5-star review from outranking seasoned freelancers.
* **Double-Blind Review:** A reputation mechanism where client and freelancer feedback remains hidden until both parties have submitted reviews or until 14 days elapse.
* **FIC:** Financial Intelligence Center (Ethiopia). The national regulatory agency receiving Suspicious Transaction Reports (STRs).
* **Hard-Block Middleware:** Express middleware (`apps/backend/src/middleware/hardBlock.ts`) that strictly halts request execution if a user has not attained the required KYC tier or if their account is suspended.
* **KycTier:** The three-level progressive compliance ladder:
  * `TIER_1`: Basic identity document and address. Enables job browsing, bidding, and contract signing.
  * `TIER_2`: Verified TIN certificate or Business Registration. Under the MVP policy Tier 1 already enables withdrawal; Tier 2 is the Phase 4 upgrade that reduces withholding from 30% to 3%.
  * `TIER_3`: Enhanced due diligence for Politically Exposed Persons (PEPs) or high-velocity/high-volume users.
* **Minor Units:** Persisting financial values as integers representing the smallest currency denomination (ETB cents, where $1.00\text{ ETB} = 100\text{ minor units}$).
* **RSA-PSS:** `SHA256withRSAandMGF1` cryptographic signing algorithm mandated by Telebirr's C2B merchant gateway for payment pre-orders and webhook payloads.
* **STR:** Suspicious Transaction Report. A mandatory AML filing submitted to the FIC by a Compliance Officer when a transaction flag is verified.
* **TMS:** Transaction Monitoring System. Automated heuristic rules detecting money laundering patterns (structuring, velocity, pass-through, and wallet mismatches).
* **UCID:** Unique Customer Identifier. A platform-wide persistent identifier assigned to each user upon registration.
* **Withholding Tax:** Statutory Ethiopian tax deducted from freelancer milestone earnings if gross milestone value $\ge \text{ETB 10,000}$ (3% for freelancers with verified TIN; 30% for freelancers without TIN).
* **WORM:** Write Once, Read Many. Storage compliance policy applied to KYC document buckets and audit log tables to prevent tampering.

---

## 8. Frontend Architecture

The frontend is a **React 18 + Vite** Single Page Application (SPA) bundled at `apps/frontend/`. It serves two completely different user experiences from a single codebase, determined at runtime by detecting the Telegram WebApp environment.

### 8.1 Entry Point & Runtime Branching (`main.tsx` → `App.tsx`)

```mermaid
flowchart TD
    Entry["main.tsx\n(createRoot, StrictMode, AppErrorBoundary)"]
    App["App.tsx\nRoot Component"]
    TMACheck{"window.Telegram\n.WebApp present?"}
    PayReturn{"pathname ==\n/payment/return?"}
    TMA["Telegram Mini App Shell\n(App.tsx JSX — mobile-first)"]
    WebApp["FullPlatformApp.tsx\n(Full browser SPA)"]
    PayReturnUI["PaymentReturn.tsx\n(Post-Telebirr redirect handler)"]

    Entry --> App
    App --> PayReturn
    PayReturn -- Yes --> PayReturnUI
    PayReturn -- No --> TMACheck
    TMACheck -- isTelegram=true --> TMA
    TMACheck -- isTelegram=false --> WebApp
```

**Key logic in `App.tsx`:**
1. All React hooks are declared unconditionally at the top (required by Rules of Hooks).
2. `useTelegramMiniApp()` is called first — it returns `{ isTelegram, initData, backButton, ... }`.
3. Two derived booleans (`isPaymentReturn`, `isNonTelegram`) determine which render path to take.
4. No hook is called conditionally; early returns only use values from already-called hooks.

---

### 8.2 Telegram Mini App Shell (`App.tsx`)

The TMA shell is a **mobile-first workspace** rendered inside the Telegram client. It is intentionally lightweight and sidebar-navigated.

#### Component Structure

```
App.tsx (root)
├── useTelegramMiniApp()          — Telegram WebApp SDK wrapper hook
├── Role Selection Screen          — First render if not authenticated
│   ├── Role picker (Client / Freelancer buttons)
│   └── Mobile fallback login form (phone + password)
└── Platform Shell (after auth)
    ├── <aside> Sidebar nav         — Desktop/tablet navigation
    ├── <main> Content pane
    │   ├── Header (topbar)
    │   └── Tab Content (conditional rendering by activeTab):
    │       ├── "home"     → Overview metrics + quick-action grid
    │       ├── "jobs"     → Open jobs list / post job form
    │       ├── "escrow"   → Milestone contract table
    │       ├── "wallet"   → Top-up form + recent top-ups list
    │       ├── "kyc"      → Fayda ID upload form + KYC status
    │       └── "disputes" → Case center (admin only)
    └── <nav> Mobile bottom navigation bar
```

#### Authentication Flow (TMA)

```mermaid
sequenceDiagram
    actor User
    participant TMA as App.tsx
    participant Hook as useTelegramMiniApp()
    participant API as api.loginWithTelegram()
    participant Backend as POST /api/v1/auth/telegram

    User->>TMA: Taps "I want to work" (FREELANCER role)
    TMA->>Hook: Reads telegram.initData
    alt initData present (inside Telegram)
        TMA->>API: loginWithTelegram(initData, role)
        API->>Backend: POST { initData, role }
        Backend-->>API: { accessToken, user }
        API-->>TMA: TelegramAuthResponse
        TMA->>TMA: api.setToken(accessToken), setTelegramAuthStatus("ready")
    else Not inside Telegram
        TMA->>TMA: setShowMobileLogin(true)
        User->>TMA: Enters phone + password
        TMA->>API: api.loginWithMobile({ phone, password })
        API-->>TMA: { accessToken }
        TMA->>TMA: api.setToken(accessToken), setTelegramAuthStatus("ready")
    end
```

#### When Telegram sign-in is unavailable

A Mini App opened on a host with no bot token cannot verify `initData`, so
the sign-in always ends in a `503`. The shell therefore asks the host what
it can do before the person picks a role:

1. It reads `GET /api/v1/auth/oauth/providers`. When the host answers
   `telegram: false`, the shell sets `telegramUnavailable`, hides the
   "Telegram Login" tab, opens the phone-and-password path, and says
   **"Telegram sign-in is unavailable"** with the reason in words the person
   can act on.
2. The probe is **advisory**. If it cannot answer, the sign-in is attempted
   anyway and the server's own error is what the person sees — a failed
   probe must never remove the only way in.
3. `startSession` refuses to attempt a Telegram sign-in the host has already
   said cannot work, so the person is not walked into a `503`.
4. A `503 TELEGRAM_NOT_CONFIGURED` from the sign-in itself sets the same
   state: the tab stays hidden and the fallback opens.

The fallback accepts **a phone number or an email address**, for signing in
and for signing up. Its tab is labelled **"Phone or Email"**, the panel
headings are **"Sign In with Phone or Email"** and **"Create an Account"**,
and the unavailable-notice says "your phone number or email address and your
password" — the labels were "Mobile Phone", "Sign In with Mobile", "Create
Mobile Account" and "your phone number and password" while the field took an
address, which told the truth about the backend and lied about the product.

**An address can create an account in the Mini App too.** The Mini App's
sign-up takes either a number or an address, and an address is **proven with
the same six-digit code** the web sign-up uses (`OnboardingVerification`,
which is channel-generic) before the account exists — an unproven address is
somebody else's inbox, and it is the login identifier. The account is then
created without a number and is given the reserved placeholder the federated
sign-ins use (§3.1). The code step replaces the form in place, with the tab
switcher hidden while it is showing, and the component's own "use a different
email" link returns to the form with the address still in it.

**A failure is reported in words, not in the server's codes.** The host
answers a credential it cannot verify with `{"error":"TELEGRAM_AUTH_FAILED",
"message":"BAD_SIGNATURE"}` — and its vocabulary is `BAD_SIGNATURE`,
`STALE_AUTH_DATE`, `INVALID_AUTH_DATE`, `NO_AUTH_DATE`, `NO_USER`. Those are
codes, not sentences: a person cannot act on "BAD_SIGNATURE". The shell maps
them to something they can (an expired session says so and offers a reload;
an unverifiable one says to reopen the Mini App or use the phone and
password), and a bare code that reaches the screen anyway is replaced with a
plain sentence.

**The failure this replaces.** The Mini App used to be handed a fabricated
session (`mock-jwt-access-token`) and a developer-facing message ("Add your
bot token to apps/backend/.env and restart the backend server"). See §8.4 for
why a server's error must never be answered by the offline mock.

#### State Managed in `App.tsx`

| State Variable | Type | Purpose |
|---|---|---|
| `telegramSession` | `TelegramAuthResponse \| null` | Full Telegram auth response after login |
| `telegramAuthStatus` | `"idle" \| "loading" \| "ready" \| "error"` | Authentication phase gate |
| `telegramUnavailable` | `boolean` | The host cannot verify a Telegram credential — the Telegram tab is hidden and the phone/password path is offered |
| `role` | `"CLIENT" \| "FREELANCER" \| "ADMIN"` | User's active platform role |
| `activeTab` | `Tab` | Which section is currently displayed |
| `walletBalance` | `number` | Wallet balance in ETB (derived from balanceMinor / 100) |
| `kycStatus` | `"NOT_SUBMITTED" \| "UNDER_REVIEW" \| "APPROVED"` | KYC verification state |
| `milestones` | `Milestone[]` | User's active milestone contracts |
| `jobs` | `Job[]` | Open marketplace jobs |
| `topUpRequests` | `TopUpRequest[]` | User's wallet top-up submissions |

---

### 8.3 Full Browser Platform (`FullPlatformApp.tsx`)

The `FullPlatformApp` is the **desktop/browser SPA** shown when a user visits the Yekis website outside Telegram. It has full routing, authentication forms, staff dashboards, and all marketing pages.

#### View & Route System

Since the app is a SPA (no React Router), navigation is controlled by the `view` state variable and `marketingPage` state. The component renders different content based on the current view:

```
FullPlatformApp.tsx
├── Marketing / Public Shell (showLanding=true OR unauthenticated)
│   ├── MarketingHeader.tsx       — AFRO-TECH-style fixed header, active navigation, theme/language/auth controls, 1024px drawer
│   ├── LandingPage.tsx           — Hero, categories, how-it-works, CTA
│   ├── FAQPage.tsx               — Frequently asked questions
│   ├── FeesPage.tsx              — Platform fee structure explanation
│   ├── LegalDocumentPage.tsx     — Shared legal-document header, table of contents, numbered sections
│   ├── PrivacyPage.tsx           — Complete Privacy Policy (version 1.1, 16 sections)
│   ├── TermsPage.tsx             — Complete Terms of Service (version 1.1, 22 sections)
│   ├── AboutPage.tsx             — Company background
│   ├── CaseStudiesPage.tsx       — Success stories
│   ├── ThankYouPage.tsx          — Post-registration / post-job confirmation
│   └── NotFoundPage.tsx          — 404 handler
│
├── Authentication Forms (not logged in, not on landing)
│   ├── Login form                — email + password → POST /api/v1/auth/login
│   ├── Register form             — email, phone, dob, role, password, consents
│   ├── Forgot password form      — POST /api/v1/auth/forgot-password
│   └── Reset password form       — POST /api/v1/auth/reset-password
│
└── Authenticated Platform Shell (user != null)
    ├── Sidebar navigation (role-aware nav items) — FROZEN, see below
    ├── Header (user avatar, notifications bell, logout)
    ├── NotificationCenter.tsx    — Dropdown notification feed
    ├── FeaturedCarousel.tsx      — Featured freelancer cards
    └── View Content (by view state & merged sub-tabs):
        ├── "overview"        → Dashboard metrics, featured talent; Needs your attention actions carry exact record ids to their destination
        ├── "jobs"            → Tabbed Jobs shell: My jobs / Find work + Proposals tab (Home Review proposals focuses the matching `focusJobId` brief card)
        ├── "proposals"       → Alias -> resolves to "jobs" + Proposals tab
        ├── "gigs"            → Tabbed Services shell: Services catalog (`GigMarketplace`) + My orders (`GigOrdersPage`)
        ├── "gig-orders"      → Alias -> resolves to "gigs" + My orders tab (`GigOrdersPage`: buyer purchases & seller gig orders, actionable printable receipt)
        ├── "my-gigs"         → GigSellerDashboard (freelancer's own gig listings, live order KPIs & inline delivery book)
        ├── "orders"          → OrdersWorkspace (gig orders bought and sold: receipt, escrow state, delivery trail, review; still reachable at `/app/orders` and from the sidebar)
        ├── "contracts"       → Tabbed Contracts shell: Overview (`ContractsWorkspace`, `focusContractId` highlights/scrolls the exact card) + Payments (`EscrowWorkspace`, `focusMilestoneId` highlights/scrolls the exact milestone row) + Disputes (`DisputesWorkspace`)
        ├── "escrow"          → Alias -> resolves to "contracts" + Payments tab (`EscrowWorkspace`)
        ├── "wallet"          → BrowserWallet (top-up, history, withdraw)
        ├── "verification"    → BrowserVerification (KYC doc upload, reachable from the topbar Avatar menu)
        ├── "chat"            → SupportChat / `ChatWorkspace` (customer support & direct messaging; Home Open Messages highlights the first unread thread)
        ├── "cases"           → Alias -> resolves to "contracts" + Disputes tab (`DisputesWorkspace`)
        ├── "settings"        → SettingsWorkspace (account, security, notifications; topbar Avatar menu)
        ├── "profile"         → ProfilePage (public view; topbar Avatar menu & sidebar footer chip)
        ├── "profile-edit"    → ProfileEditPage (edit bio, skills, portfolio)
        └── "profile-studio"  → ProfileStudioPage (curated profile/portfolio builder with autosave, preview, publish and revision history)
```

**Session restore loader (`components/SessionLoader.tsx`, `components/SessionLoader.css`).** While a stored browser token is checked, `FullPlatformApp` gates the first paint on `authReady` and renders `SessionLoader` instead of the marketing landing or sign-in screen. The loader is an inline SVG built from the four `yj-logo.svg` shapes: blueprint guides appear, the J hook and Y arms draw in sequence, the dot closes the mark, the shapes fill, and a short sheen settles — all CSS, all one-shot, finishing in about 1.25 seconds. The animation runs alongside the real `/api/v1/auth/me` request and owns no timers, so it never holds the workspace open; the splash unmounts as soon as the session check settles. The visible caption remains “Restoring your session…”, a native indeterminate `<progress>` announces the busy state, and under `prefers-reduced-motion: reduce` the finished logo and a static progress segment are shown immediately with no animation.

#### Finishing the profile: when the platform asks, and when it waits

A new account has no photo, no name, no bio and no verified identity, and the
platform needs all four before it can be trusted with anyone's money. Two
mechanisms ask for them, and they are deliberately not the same mechanism.

**A new account is taken to the profile section, and the checklist is opened.**
Registration does not drop the person on the dashboard. `completeRegistration`
navigates to `/profile` and puts `showProfileCompletion` in the router state,
which opens `ProfileCompletionDialog` — the checklist that says exactly what
is missing (photo, name and bio, and for a freelancer the skills). This is
the moment the ask is relevant: the account is brand new and the person has
not done anything else yet. The Mini App does the same thing its own way —
a new account lands on its **Profile** tab (account details and the Fayda
identity check), because that is the Mini App's profile section. Signing in
to an account that already exists changes nothing.

**The banner waits.** The "Finish your profile" banner used to be on screen
the moment the workspace loaded, which is the worst moment for it: the person
has just arrived, has not looked at anything, and a bar about their missing
photo is the least useful thing on the page. It is now **armed** — allowed to
speak at all — only when the session has warmed up:

| Arming condition | What it means |
|---|---|
| 45 seconds in the workspace (`PROFILE_NUDGE_DELAY_MS`) | The person is reading and thinking |
| Three or more distinct views opened in the session | The person is moving around the platform |

Three, not two: every new account lands on the profile section by itself, so
two views is what an account sees before it has done anything — that is the
checklist's job, not the banner's. The banner also stays out of the profile
section (`profile` and `profile-edit`), because that is where the work is
done and a banner about it there is noise.

**A dismissal is remembered, and forgotten when it no longer applies.** The
dismissal used to last for one page load, so the banner came back on the next
visit as if it had never been answered. It is now remembered per account
(`yekis_profile_nudge_dismissed_<userId>`) and cleared the moment the profile
is complete — a photo and a completeness score of 85 or more — so an account
that filled its profile in later is not carrying "do not remind me" forever.

#### Whose profile is on screen

The `profile` view shows **one** profile, and the shell has to know **whose**.

`viewUserId` is the answer: `null` means my own profile, anything else means
somebody else's. Everything that follows from it:

| | My own profile | Somebody else's |
|---|---|---|
| Breadcrumb | "My Profile" | The person's name (their profile reports it once it has loaded) |
| Section heading | "Public Marketplace Profile" | The person's name |
| "Edit Profile" button | Shown | **Not shown** — it opens the editor for *my* profile, so offering it over somebody else's page said their page was mine, and the editor it opened was mine too |
| "Report Profile" button | Not shown | Shown (`ProfilePage` asks the server whether the profile is mine) |
| "My Profile" in the sidebar | Highlighted | Not highlighted — it is not my profile |

**Every entry point that means "my profile" goes through `openMyProfile()`**:
the sidebar item, the avatar in the topbar, the chip at the foot of the
sidebar, the command palette, the "Back to Profile" button in the editor and
the end of a registration. They used to call `setView("profile")` directly,
which kept whichever profile was last opened — so clicking "My Profile" after
looking at somebody else showed that person again, and the workspace counted
somebody else's page as yours. Opening somebody else's profile goes through
`openProfileOf(id)`, and signing out clears both.

**The name comes from the profile, not from the caller.** `ProfilePage`
reports the profile it loaded (`onProfileLoaded`), so the breadcrumb names the
person for every path that can open a profile — the featured carousel, a gig
seller, a chat partner — not only for the ones that happen to know the name
already. The name arrives a moment after the click, so the breadcrumb shows
"Member Profile" until it does. A profile with **no name at all** reports an
empty display name, and the generic label stands in for that too — an empty
heading is worse than the generic one.

The Mini App has no other people's profiles — its Profile tab is the
signed-in account's own details and identity check — so this is a
browser-platform rule.

#### The Sidebar Is Frozen (does not scroll with the body)

`.platform-shell.sh-shell` is a **grid** (`256px minmax(0, 1fr)`), so the
sidebar is a grid item and the grid would normally **stretch it to the height
of the row** — and the row is as tall as the main content. On a long page the
sidebar therefore became taller than the viewport and scrolled away with the
body, taking the navigation with it: by the time the user reached the bottom
of the page there was no way to change section.

The base rule (`apps/frontend/src/styles/shadcn-dashboard.css`) fixes it:

```css
.platform-shell.sh-shell .platform-sidebar {
  position: sticky;   /* pins it to the viewport while the grid area scrolls under */
  top: 0;
  align-self: start; /* stops the grid stretching it to the row height */
  height: 100vh;     /* exactly one viewport tall */
  overflow-y: auto;  /* scrolls its own contents if the nav is taller than the screen */
}
```

The `sh-variant-inset` and `sh-variant-floating` variants override `top` and
`height` (both more specific than the base rule), and at `≤ 768px` the sidebar
becomes a drawer with `position: fixed !important`. The layout properties live
in the un-themed base rule so the dark theme cannot diverge from them.

The **topbar** was already frozen the same way (`position: sticky; top: 0`),
and the **ops console** sidebar was already `position: fixed`
(`apps/frontend/src/styles/ops-console.css`). The browser-platform sidebar was
the only one that scrolled.

The ops console's visual layer is the single scoped
`apps/frontend/src/styles/ops-console.css`, imported by `OpsConsole.tsx` after
`shadcn-dashboard.css`. It applies the AsellaOrganic dashboard design across
the whole console: zinc/slate surfaces (`--ops-bg: #f8fafc`,
`--ops-panel: #ffffff`, `--ops-border: #e4e4e7`), emerald accent `#059669`,
12px card radius (`--ops-card-radius`), subtle single-elevation shadows with
hover lift, DM Sans typography, compact uppercase table headers and bordered
controls. KPI cards use colored 36px icon tiles and a ruled footer
(`.sh-kpi-*` on Overview, `.kv` cards on Risk/Retention), while standard cards
(`.card`, `.ui-card`, `.sh-card`, `.kv`, `.stat`) share the same radius,
border, shadow and hover treatment. The dark-mode override block only
re-points the colour tokens.

The sidebar follows the AsellaOrganic sidebar design directly: a deep-charcoal
`#1a1a1a` surface in both themes, 260px expanded / 60px desktop icon rail, a
3-line hamburger toggle in the top-left brand row, uppercase dim section labels
with hairline dividers, all sections visible until folded, rounded neutral
active pills (`rgba(255,255,255,0.13)`), circular amber count badges, and a
bottom profile row with avatar, name, role and sign-out. Collapsed, the sidebar
keeps every section's icons in 44×42 tiles with corner badges, the active tile
highlighted, and only the account avatar at the foot. On phones the same
charcoal sidebar is the off-canvas drawer with 44px touch targets. The topbar
carries the breadcrumb only; the old back arrow and local history back-stack
were removed. Newer console components (Member Retention progress cards, the
shared `Empty` primitive, the expandable KPI trigger, wrapping table cells,
icon-only buttons, notification popover wrapper and loading/check helpers) are
appended in the same stylesheet using the same tokens. The former neutral
`ops-rebrand.css` override layer is removed; the AI Support Center keeps its
own `--ai-*` palette scoped under `.yekis-ai` in
`features/ai-support/support.css`.
Two invariants apply to every rule in `ops-console.css`:

* All geometry lives in un-themed base rules; the `:root[data-theme="dark"]`
  blocks may only change `color`, `background`, `border-color`, `box-shadow`
  and `opacity` (`docs/theme-parity/README.md`).
* Status, severity and badge indicators are **bold coloured text only** — no
  tinted pill, border, dot pseudo-element or icon tile (`docs/rule.md`). The
  notification bell's unread marker is therefore the `.notif-count` numeral
  rather than a coloured dot, and the Action Center has no blinking severity
  chip.

Touch ergonomics are declared in the same file: at `<= 1024px` the header,
drawer, tab and bot controls are 44 px, range segments and document tiles keep
a 44 px target, the 24 px profile switch grows a transparent `::after` hit area
instead of a bigger track, and at `<= 768px` the YekisBot launcher/panel and
toasts sit above the fixed bottom nav while the bottom-nav labels wrap to two
lines instead of truncating.

> Note: the Telegram Mini App (`App.tsx`) does **not** use this sidebar — it
> uses the horizontal browser-tab navigation (`platform-tab-bar`, also
> `position: sticky`). See §8.2.

#### Role-Based Navigation (FullPlatformApp)

> For the complete per-item breakdown of what every sidebar view shows and executes for Clients, Freelancers, and Dual-Role accounts, see [docs/SIDEBAR_FEATURES_REFERENCE.md](./SIDEBAR_FEATURES_REFERENCE.md).

| Role | Nav Items Shown |
|---|---|
| `CLIENT` | Overview, Jobs, Proposals, Gigs, Contracts, Escrow, Wallet, Chat, Verification, Profile |
| `FREELANCER` | Overview, Find Work, Proposals, Gigs, My Gigs, Contracts, Escrow, Wallet, Chat, Verification, Profile |
| `ADMIN` / `MEDIATOR` | Overview, Jobs, Proposals, Gigs, Contracts, Escrow, Wallet, Chat, Verification + Staff Dashboard link |

Jobs and Proposals are two separate tabs. **Jobs** is the brief board — browse
open briefs, publish a brief, and (for a client) the briefs you have published.
**Proposals** is the proposal pipeline — the bids a freelancer has sent, and the
bids a client has received against their own briefs, where shortlisting,
accepting and rejecting happen. The old browse/proposals segmented control
inside the Jobs workspace is gone; the sidebar owns the split.

#### Sidebar Activity Dots

A sidebar tab lights a small dot when something in it has not been looked at
yet. The dot is anchored to the tab's icon, so it sits in the same place
whether the sidebar is expanded or collapsed into an icon rail.

Two signals feed it, and both mean **"not looked at yet"**:

1. **Unread notifications routed to that view.** The mapping in
   `apps/frontend/src/api/notificationTargets.ts` is the single source of
   truth for both deep-linking and dot counts: if clicking a notification
   takes you to the Proposals tab, then an unread proposal notification is
   what lights the Proposals tab up. A notification with no destination
   lights nothing up — there would be nowhere for the person to go.
2. **New briefs on the Jobs tab.** The backend has no "a brief was published"
   notification type, so the Jobs tab tracks it on the client with a per-user
   watermark of the newest brief the person has already been shown
   (`yekis:jobs-seen-at:<userId>` in `localStorage`). Only accounts that work
   (freelancers) get this, and their own briefs are excluded from the count.

The bell and the dots read **one shared feed**
(`apps/frontend/src/api/notificationFeed.ts`): a single poller and a single
immutable snapshot published through `useSyncExternalStore`, so the badge on
the bell and the dot on a tab can never disagree about what is unread. The
snapshot keeps its identity when a poll returns the same records, so a
consumer does not re-render every fifteen seconds for nothing.

Opening a view **is** looking at it: the notifications routed to that view are
marked read (`POST /api/v1/notifications/:id/read`) and the Jobs watermark
moves forward to the newest brief. The dot therefore always means "not looked
at yet" and never "something happened at some point" — which is the only way a
signal survives. The count itself lives in the tab's accessible label
(`aria-label` and `title`); the dot is only a dot.

#### Button Ergonomics: One Shape per Row, a Fingertip Target on Touch

Every row of controls in the browser platform is read as **one group**, so the
controls in a row share a height, a type size and a shape. The sub-header
action row (Quick Jump, Refresh, Browse services, Post a job) is the worked
example: the text action used to keep the generic 36–44px height while the
buttons beside it were 29–31px, and on a phone it was the only rectangular
control between three 30px pills. The row now wears one metric per breakpoint
(31px on a desktop, 30px on a phone) and one radius.

A compact control is still a real target. Where the row is deliberately small,
the **visual** stays small and the **hit area** grows: on a coarse pointer a
transparent `::after` overlay extends the control to 44px without touching
the controls 6px away beside it.

```css
@media (pointer: coarse) {
  .sh-subnav-right .sh-btn,
  .sh-subnav-right .sh-icon-only-btn,
  .sh-subnav-right .sh-text-action {
    position: relative;
  }

  .sh-subnav-right .sh-btn::after {
    content: "";
    position: absolute;
    inset: -7px 0;   /* vertical only: the neighbours keep their own target */
  }
}
```

#### Narrow-phone guard rails (320–360px)

Below 360px the profile-setup nudge stacks its two buttons full width and pins dismiss to the top-right corner so the action row cannot cross the card edge. The five-item bottom navigation clamps its label size (`clamp(0.56rem, 2.7vw, 0.7rem)`), keeps labels on one line with ellipsis, and tightens padding below 360px; Ops bottom-nav labels step down to 10px/12px at the same width. Wallet transaction movements use compact padding, full-width search and status filters, wrapping KPI values and a single-column KPI grid below 360px. Inputs inherit `min-width: 0; max-width: 100%` and body text breaks long words so grids and flex rows cannot be stretched by intrinsic content. Chat thread names take their own line below 380px (role badge and time on the next line), the composer reserves `env(safe-area-inset-bottom)`, and short landscape viewports reduce the chat workspace height. All of these rules live in un-themed base or media-query blocks, keeping light/dark geometry identical. At ≤1024px the floating Ask Yekis launcher and panel sit above the fixed bottom navigation (`z-index: 100`, launcher `bottom: calc(80px + env(safe-area-inset-bottom, 0px))`, panel `bottom: calc(140px + env(safe-area-inset-bottom, 0px))`) so the consumer mobile nav cannot cover the button or its dialog; the panel is capped at `min(62dvh, calc(100dvh - 220px))` there, while above 1024px the cap is `min(62dvh, calc(100dvh - 150px))` so its header clears the sticky 60px topbar.

Anything that is **not** deliberately compact carries its own 44px minimum
(`min-height: 44px`) on a touch screen — the wallet tabs, the conversation
filters, the new-thread button, the contracts status tabs, the service card
call-to-action, the account menu items and the side-drawer account chip.

Two rules make that guarantee hold, and both were learned from defects:

1. **The touch-target rule must come after the base rule.** A `min-height:
   44px` block written *above* the `.tx-tab-btn` / `.sh-avatar-menu-item`
   base rules was silently overwritten by them, so those controls were 40px
   and 36px on a phone. The touch rule now sits after the rule it protects.
2. **A more specific rule wins even when it is older.** `.sh-filter-card
   .sh-seg-btn` (0,2,0) beat the generic `.sh-seg-btn` (0,1,0) touch rule,
   which left the contracts status tabs at 38px. The specific rule now states
   the 44px minimum itself.

An icon-only control is never left unstyled: the wallet's top-up toggle
(`.btn-icon`) had no rule at all and rendered as a bare 18px glyph with an
18x18 hit area. It is a 44px square icon button that uses the same surface,
radius and colour tokens as every other icon control in the app.

#### Staff Dashboard (`StaffDashboard.tsx`)

Accessible to users with `staffRole === "COMPLIANCE_OFFICER"` or `staffRole === "ADMIN"`. Provides:

| Tab | Component | Backend API |
|---|---|---|
| Top-Up Queue | `TopUpQueue.tsx` | `GET /api/v1/wallet/topups/admin/queue` |
| KYC Queue | `KycQueue.tsx` | `GET /api/v1/kyc/admin/queue` |
| Disputes Queue | `DisputeQueue.tsx` | `GET /api/v1/disputes/admin/queue` |
| Compliance Panel | `StaffCompliancePanel.tsx` | `GET /api/v1/tms/flags` |
| Profile Reports | `ProfileReportsQueue.tsx` | `GET /api/v1/profiles/reports/admin` |

---

### 8.4 API Client Layer (`apps/frontend/src/api/client.ts`)

All HTTP calls are centralized in a single `api` object exported from `client.ts`. It uses the native `fetch` API with a `Bearer` JWT token injected via `api.setToken(token)`.

#### Key Design Properties

- **Token Storage:** the access and refresh tokens live in `localStorage` under `yekis-api-token` and `yekis-refresh-token`, so a reload keeps the session. `api.setSession()` writes both; `api.clearToken()` removes them.
- **Base URL:** reads from `import.meta.env.VITE_API_BASE_URL` at build time and defaults to the empty string, so the API is same-origin. A deployment therefore serves the SPA and the API from one origin — which is also what the Telegram Mini App requires, because it refuses a page that is not same-origin with its own host.
- **Error Handling:** a non-2xx response throws an `Error` carrying the API's own `message` (falling back to its `error` code, then `HTTP <status>`). The error's `code` is the API's machine-readable code, so a caller can tell `INVALID_CREDENTIALS` from `PHONE_IN_USE` from `TOO_MANY_LOGIN_ATTEMPTS` without matching on the wording.
- **FormData Support:** Methods like `createTopUpRequest`, `submitKycDocuments`, and `submitFreelancerFaydaSelfie` send `multipart/form-data` for file uploads.

#### The offline mock, and when it may answer

`mockStore` (`apps/frontend/src/api/mockData.ts`) is a **stand-in for the absence of a server**: no backend at all, or the dev proxy's explicit `X-Yekis-Offline: 1` header. It lets the frontend run with nothing behind it.

It is **not** a stand-in for a server that answered with an error. A server that answered has answered, and its answer must reach the caller. So by default a 404/502/503/504 falls back to the mock, and a call can opt out with `strictHttpErrors: true`, which makes it throw the real status **and** refuses to fabricate a response on any path - a status code, an unreadable body, a non-JSON content type, a parse failure, or the dev proxy's `X-Yekis-Offline: 1` signal itself. That last case matters because the proxy can return HTTP 200 with the header set: a strict call reports `API_OFFLINE` (503) instead of mock data even then, and staff/ops paths are strict by default through `isStaffApiPath()`.

Broadcast operations are never answered by the offline store. A mock session or the offline header fails with `MOCK_BROADCAST_UNSUPPORTED` (501) and tells the operator to connect the API; a strict call surfaces `API_OFFLINE` (503) first. Returning a generic empty object would make a blank draft look valid and invent audience, provider and delivery counters.

**Every authentication call opts out.** `loginWithTelegram`, `loginWithTelegramCode`, `linkTelegram`, `unlinkTelegram`, `login`, `loginWithMobile` and `register` are all strict. The reason is concrete: a host with no bot token answers `503 TELEGRAM_NOT_CONFIGURED`, and the mock would otherwise stand in for it and hand back `accessToken: "mock-jwt-access-token"` — a token no server issued. The Mini App looked signed in, every request that followed was refused with a 401, and the real reason never reached the person. A fabricated session is worse than a failed one, because it is a failure the person cannot see. Once an intentional offline/mock session token (`"mock-jwt-access-token"` or `"demo-..."`) is active, `ApiClient` (`isMockSessionToken()`) short-circuits non-strict workspace requests directly to `mockStore` (and `socket.ts` skips `/api/v1/ws` connections) so editing profile or browsing never sends a mock token with a malformed `Bearer` header to a live backend.

#### Key API Methods

| Category | Method | Backend Endpoint |
|---|---|---|
| **Auth** | `loginWithTelegram(initData, role)` | `POST /api/v1/auth/telegram` |
| **Auth** | `loginWithMobile({ phone, password })` | `POST /api/v1/auth/login` |
| **Auth** | `register(payload)` | `POST /api/v1/auth/register` |
| **Auth** | `getMe()` | `GET /api/v1/auth/me` |
| **Wallet** | `getWallet()` | `GET /api/v1/escrow/wallet` |
| **Top-Up** | `createTopUpRequest(formData)` | `POST /api/v1/wallet/topups` |
| **Top-Up** | `getTopUpRequests()` | `GET /api/v1/wallet/topups` |
| **KYC** | `getKycStatus()` | `GET /api/v1/kyc/status` |
| **KYC** | `submitFreelancerFaydaSelfie(formData)` | `POST /api/v1/kyc/fayda-selfie` |
| **Jobs** | `getJobs({ status, category, page })` | `GET /api/v1/jobs` |
| **Jobs** | `createJob(payload)` | `POST /api/v1/jobs` |
| **Jobs** | `submitProposal(payload)` | `POST /api/v1/jobs/:id/proposals` |
| **Contracts** | `getContracts()` | `GET /api/v1/contracts` |
| **Contracts** | `acceptContract(id)` | `POST /api/v1/contracts/:id/accept` |
| **Escrow** | `getMilestones()` | `GET /api/v1/escrow/milestones` |
| **Escrow** | `fundMilestoneFromWallet(id)` | `POST /api/v1/escrow/fund-from-wallet` |
| **Escrow** | `acceptMilestone(id)` | `POST /api/v1/escrow/milestones/:id/accept` |
| **Disputes** | `getDisputes()` | `GET /api/v1/disputes` |
| **Disputes** | `raiseDispute(payload)` | `POST /api/v1/disputes` |
| **Notifications** | `getNotifications()` | `GET /api/v1/notifications` |
| **Profiles** | `getProfile(id)` | `GET /api/v1/profiles/:id` |
| **Reviews** | `submitReview(payload)` | `POST /api/v1/reviews` |

---

### 8.5 Telegram WebApp Hook (`useTelegramMiniApp.ts`)

Located at `apps/frontend/src/telegram/useTelegramMiniApp.ts`. Wraps the Telegram JavaScript SDK (`window.Telegram.WebApp`) with React hooks.

```typescript
// Returns:
{
  webApp: TelegramWebApp | null,  // raw Telegram WebApp object
  isReady: boolean,               // true after webApp.ready() called
  isTelegram: boolean,            // true only if initData is non-empty
  initData: string,               // raw Telegram initData string for backend verification
  unsafeUser: TelegramUser | null,// unverified user object from initDataUnsafe
  themeParams: ThemeParams,       // Telegram theme colors
  colorScheme: "dark" | "light",  // Telegram theme mode
  backButton: BackButton | null,  // Telegram native back button
}
```

**Platform detection:** `isTelegram = Boolean(webApp?.initData)`. If `initData` is empty (e.g., browser), the app renders `FullPlatformApp` instead of the TMA shell.

---

### 8.6 Payment Return Handler (`PaymentReturn.tsx`)

Handles the redirect URL after a Telebirr C2B external payment checkout completes. Detected by `window.location.pathname === "/payment/return"`. Reads query parameters from the URL to display success/failure to the user. This is part of the legacy external-provider payment flow (now superseded by wallet-first funding).

---

### 8.7 Frontend Build & Dev Configuration

| Property | Value |
|---|---|
| Framework | React 19 + Vite 8 (Rolldown) |
| Language | TypeScript (strict) |
| Linting | ESLint with `react-hooks/rules-of-hooks` and `react-refresh` |
| CSS | Vanilla CSS (`index.css` design system) + per-feature CSS files (`landing-v2.css`, `shadcn-dashboard.css`, `ops-console.css`, …) |
| Icons | `lucide-react` |
| Environment Variable | `VITE_API_BASE_URL` |
| Dev Server | `pnpm dev` → `http://127.0.0.1:3000` |
| Public Assets | `/public/` (SVG logo, payment provider images) |
| Internationalization | `i18n.ts` — four locales, 598 keys each |

> **The React version in this table was 18 in earlier revisions; the project
> now runs React 19** (`apps/frontend/package.json` pins `^19.3.0`).

---

### 8.8 The Operations Console (`apps/frontend/src/pages/ops/`)

> **Complete Admin & Employee References**: For the full role-by-role specification of all 23 Operations Console sidebar views and controls, see [docs/ADMIN_STAFF_SIDEBAR_FEATURES_REFERENCE.md](./ADMIN_STAFF_SIDEBAR_FEATURES_REFERENCE.md). For the widget-by-widget specification of the Overview Command Center (`Overview.tsx`), Command Palette, Notification Bell, and Layout Customizer, see [docs/ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md](./ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md).

* **Purpose:** The staff workspace — 23 pages covering support, mediation, identity review, moderation, finance, reconciliation and administration.
* **Entry point:** `FullPlatformApp.tsx:871-878` — if `user.staffRole` is set, the console **takes over the entire SPA shell**. There is no marketplace fallback for staff.

#### The shell

| Piece | Where | What it does |
|---|---|---|
| Nav | `opsNav.ts:42-132` | 23 items in **6 groups** — Overview; Cases (support, disputes, risk); Review Queues (KYC, profile reports, gigs, receipts); Financial (contracts, payments, payouts, escrow, reconciliation, tax, ledger, reports); Administration (users, staff, featured, bot, audit, monitoring); Account (profile) |
| Sidebar & Shell | `OpsConsole.tsx` | CSS Grid shell (`256px minmax(0, 1fr)`) synced with `ShadcnLayoutContext` (`sidebarVariant`, `sidebarCollapsed`, `dashboardVariant`, `opsSubTab`, `commandPaletteOpen`), `YekisAvatar`, history back navigation, overlay drawer `< 1024px`, and a mobile bottom nav carrying the first four permitted items |
| Command Palette | `components/CommandPalette.tsx` | Native `<dialog>` (`showModal()`, `closedby="any"` + pointer-bounds light-dismiss fallback), Ctrl/⌘+K. Indexes Dashboard Views, permitted pages, live records (contracts, users, disputes, KYC, payouts), and Appearance & Layout quick actions |
| Action Center | `components/actionCenter.tsx` | Turns live data into a prioritised directive list, severity **3 = critical / 2 = high / 1 = queue**: breached dispute SLAs, open critical risk flags, failed health checks, reconciliation mismatches, pending payouts, KYC awaiting review, open profile reports |
| Notification Bell | `components/NotificationBell.tsx` | Reads `GET /notifications` on mount and on every socket event; a row is **disabled** when the signed-in role cannot open its target page |
| Theme | `theme/ThemeContext.tsx` | `localStorage["yekis-theme"]`, else `prefers-color-scheme`; writes `data-theme` on `<html>` and syncs the Telegram WebApp header colours |

There is **no React Router** — `page` is a `useState<OpsPageId>` and `focusId` carries a deep-linked record id.

#### The frontend permission model

`opsPerms.ts` maps each of the 23 page ids to exactly **one** backend permission key. `useOpsPerms()` fetches the live matrix from `GET /api/v1/admin/permissions/matrix` and replaces the local map; if that fetch fails it falls back to a hard-coded matrix "so it degrades to something close to correct rather than to 'hide everything'". `SUPER_ADMIN` and `ADMIN` are handled by a wildcard.

`can()` is used in exactly **four** places: sidebar filtering, the deep-link fallback, the command palette, and the notification bell.

> **No ops page gates its action buttons by permission.** Every `disabled=` attribute is driven by an in-flight flag, by row state, or by empty-form state — never by the operator's role. The **backend** is the enforcement point: a `SUPPORT` operator who reaches a page they should not see still gets `403 PERMISSION_DENIED`. Hiding a nav item is a courtesy, not a control.

#### The API layer

`opsApi.ts` is an **adapter, not a second client**: every call goes through the shared `api` singleton, so the base URL, the Bearer token, the automatic refresh and the request-id handling are identical to the rest of the SPA. It owns the translation from wire shapes (`opsBackend.ts`) to the compact console model (`opsTypes.ts`).

There are two distinct fallback mechanisms:

- **`soft(promise, fallback)`** — suppresses expected `403 PERMISSION_DENIED` / `STAFF_ROLE_REQUIRED` errors for restricted roles when building aggregates (unless `ignoreAllErrors=true`), and lets unexpected HTTP/network errors surface cleanly instead of silently masquerading as empty queues. Live authenticated staff calls use `strictErrors: true` in `api/client.ts` so they never fall back to `mockStore`.
- **`opsListApi.*`** — deliberately does **not** fall back. The rejection propagates so the page renders an `ErrorBox`, because a missing or shadowed route should surface as a failure rather than looking like empty data.

`opsFallbackData.ts` (18.7 KB of mock constants) is **orphaned** — imported by nothing. The real empty state is zeroed data and `.sh-chart-empty` indicators, never mocked rows or fabricated percentages.

#### Remediated client-only stubs, data accuracy & workspace parity

- **Escrow funding is stated, never assumed (`opsApi.ts` `toEscrow`, `opsTypes.ts` `Escrow`, `opsBackend.ts` `RawEscrow`, `pages/Escrow.tsx` `railLabel`/`fundingCheckLabel`, `financeAdmin.service.ts` `listEscrows`)**: the console mapped `rail: primaryTx?.provider ?? "WALLET"`, so a milestone with **no** `PaymentTransaction` — including one never funded — displayed `WALLET` in the list row, the detail header, the Funding Rail cell, the evidence viewer and the CSV export, and the readiness check read `No Linked Payment TX` beside it. The detail line also read `Funded <createdAt>`, i.e. the moment the milestone row was created, which for an unfunded milestone is the only date there is. `rail` is now `string | null`; `listEscrows` returns `fundedAt` (the `SUCCESS` payment's time, else the `ESCROW_FUND` journal's `postedAt`, else `null`), and the page distinguishes **Inbound Rail TX Recorded**, **Funded From Client Wallet** and **No Linked Payment TX**, showing `Funded <fundedAt>` only when money actually landed (with `Opened <createdAt>` beside it) and `Not funded yet` otherwise.
- **Generic action endpoints & synthetic calculations removed**: `Contracts`, `Payments`, `Escrow`, `Reconciliation`, `Ledger`, `Reports`, `DisputeQueue`, `ReportsQueue`, `WithholdingReports`, and `EvidenceViewer` no longer call non-existent generic `/admin/*` endpoints, compute fake fee/tax/VAT ratios (`10%`, `3% WHT`, `15% VAT`, `4500000` fallbacks, fake `deriveLegs()` GL rows, `TB26101899201`, `SHA256-OK-*` seals, hardcoded deliverable file lists, or always-passing integrity badges), or submit unsupported `RESOLVED_WARNED`/`RESOLVED_ACCOUNT_RESTRICTED` or `SWITCH_RAIL`/`RETRY`/`HOLD` outcomes. Fees read `feeConfiguration` from `dashboard/summary`, `reports/summary`, and `contracts/:contractId`; journal drawers render real `entries[]` legs & `idempotencyKey`; reports render DB-derived trailing-6-month `months` / `rails` (`TELEBIRR`, `CBE_BIRR`, `M_PESA`) / `categories`; and SVG charts use minor units with adaptive `ETB`/`K`/`M` formatting (`unit="count"` on entity-count Donuts).
- **Staff module permission & query alignment**: Backend guards on `tms`, `topups`, `finance`, `featured`, `bot`, and `staff/reports` were aligned onto `requirePermission(...)`, `profiles.moderate` was added to `COMPLIANCE_SET`, `listReconciliation` filters `recStatus` prior to pagination slicing, `listPayouts` & `getContractDetail` return real KYC tier/status fields, and `monitoring/health` reports `cbeConfigured` & `mpesaConfigured` checks alongside Telebirr.
- **Phase B Ops Integrity, GL Truth & Queue Alert Routing (`OPS-03`, `OPS-05`, `OPS-09`, `OPS-10`, `OPS-11`, `OPS-13b`, `OPS-14`, `OPS-16`)**: `getDashboardSummary()` and `getReportsSummary()` compute platform fees (`4000-REVENUE-PLATFORM-FEES`), disbursement fees (`4010-REVENUE-DISBURSEMENT-FEES`), and withholding (`2050-LIABILITY-WITHHOLDING-ERA`) live from `LedgerEntry` with zero percentage fallbacks, share `getReconciliationSummary()` with `Overview`, `Reports`, `Reconciliation`, and `actionCenter.tsx`, and gate `ledgerIntegrity` strictly on `ledger.view || monitoring.view` (rendering `"Restricted"` for unauthorized roles while keeping `topups.review` Compliance-only and `FINANCE_ADMIN` without `monitoring.view`). `WithholdingReports` reads `res.items`, binds `withholdingEnabled` from `GET /api/v1/finance/withholding`, and references `Account 2050`; `Contracts` displays live `${feePctLabel} combined fee · Withholding deferred (0%)`; legacy `CHAPA` records roll into `legacy` / `"CHAPA (legacy)"` while `demoActivity.ts` uses active rails only; `Users.tsx` + `withUserDetail` preserve live KYC/suspension state without stale `[rows]` closures; `Payouts.tsx` disables settlement actions on `CONFIRMED | FAILED | REVERSED`; `/telegram/health` & `/telegram/info` share `probeBotDiagnostics()` returning HTTP `200` 5-state diagnostics (`not_configured | invalid_token | unreachable | degraded | ok`, never `500`); and `notifyStaffOfEvent()` (`staffAlerts.ts`) routes queue notifications strictly by `STAFF_ALERT_PERMISSIONS`.
- **Native accessible dialogs (`OpsActionModal`, `CommandPalette`)**: Replaced all 9 `window.prompt()` / `window.confirm()` calls (`Risk`, `Receipts`, `DisputeQueue`, `Staff`, `BotOperations`) and `CommandPalette` with native `<dialog>` elements (`showModal()`, `closedby="any"` + pointer-bounds light-dismiss fallback, `overscroll-behavior: contain`), `scrollbar-gutter: stable`, interactive `<button type="button">` queue rows, and labeled inputs.
- **Risk & Fraud queue and case workspace (`Risk.tsx`, `CaseMessagePanel.tsx`, `ui.tsx`, `ops-console.css`, `opsApi.ts`, `opsBackend.ts`, `opsTypes.ts`, `modules/tms/tms.service.ts`, `tests/ops-risk-console.test.ts`)**: the queue has four clickable KPI cards (**Awaiting review**, **Critical alerts**, **STR overdue**, **STR filed**) fed by the server's queue-wide `stats`, each showing its count and this-week-minus-last-week change; clicking one applies its status/type/overdue preset and clicking it again clears the preset. The toolbar searches email, phone or UCID and filters by human-labelled rule type and status, and the table adds a **Review** action per row. `opsApi.riskFlag` fetches a deep-linked flag by id when it is not on the current page. Opening a flag shows a case workspace with a breadcrumb, risk level, status/age, wallet and hold state; left-hand cards render the masked rule evidence (phone/account values expose the raw value only in the title), KYC/tier, flags on the user, STR reference, an activity timeline (detected, deadline alert, STR filed, dismissed, latest member-visible staff reply) and review notes; the right-hand `CaseMessagePanel` is the member's existing support thread with message dates, a waiting/replied status line, a rule-aware draft (`WALLET_MISMATCH` asks which phone and payout account were used), a longer reply box, Send message and **Open in Support Desk**. The panel keeps the labelled `role="log"`/`aria-live` thread, submits on Enter only when the IME is not composing, and calls `POST /chat/admin/conversations/message-user` for the first message and reuses the thread id afterwards. The grouped bottom **Decision** bar holds Lift hold, Dismiss flag, File STR and the late-top-up Credit client action. All `.risk-*` rules live in an inline-size container named `risk-page` with 920/900/720/520/360/300px breakpoints; statuses are bold text (no pills); colours come from `--tone-*` mixes and geometry is theme-invariant. On desktop the decision bar is sticky and reserves 148px right padding for the floating Ask Yekis launcher; the queue leaves 56px bottom margin so its pager can scroll clear of the launcher; below 720px the decision bar is static and the case grid is one column.
- **Profile Reports queue and case workspace (`ReportsQueue.tsx`, `ops-console.css`, `opsApi.ts`, `opsBackend.ts`, `opsTypes.ts`, `api/client.ts`, `api/mockData.ts`, `modules/profiles/staff-profile.routes.ts`, `tests/ops-profile-reports-console.test.ts`)**: the queue heading is **Profile Reports** with four clickable tinted-band KPI cards (**Awaiting moderation**, **Critical / High**, **Repeat offenders**, **Escrow at risk** showing ETB minor-unit exposure) fed by the server's queue-wide `stats`; each shows `Since last week` with the 7-day change and an active outline when its preset is applied. The toolbar searches name, email, UCID or excerpt and filters by violation type and status; the table lists Reported user, Violation, Severity, Reported, Escrow and a per-row **Review** button. The case shows the breadcrumb `Profile Reports / <violation>`, name with severity/status text labels and the escrow total with active/no active escrow; left-hand cards render the tinted **Why this was reported** quote/reason/details/source and **Reported account** (email, role, KYC, report/warning history and an Inspect link); right-hand cards render **Submitted evidence** (viewer), the blue-tinted **Reporter** card and **Moderation history**. A sticky **Decision** bar holds the note-template select and **Dismiss**, **Hide profile**, **Ban & suspend** confirmations, preserving hotkeys `↑↓`, `W`/`H`, `B`, `D` and `R`. `GET /api/v1/staff/reports` accepts `status`, `reason`, comma-separated `severity`, `search`, `repeat`, `escrow` and `reportId`, enriches rows with severity/prior counts/active escrow exposure/checks/resolved history, and returns `stats` for the four cards; the mock route mirrors these filters and stats. All `.report-*` CSS lives in the inline-size `report-page` container at the end of `ops-console.css` with 920/900/720/520/360/300px breakpoints and theme-safe `--tone-*` mixes; the desktop decision bar reserves 148px right padding for the floating Ask Yekis launcher and the queue reserves 56px bottom margin for the pager. Below 720px the decision bar scrolls statically, the case becomes one column and the KPI cards collapse 4 → 2 → 1.
- **Support Desk queue and case workspace (`SupportDesk.tsx`, `ops-console.css`, `opsApi.ts`, `opsBackend.ts`, `api/client.ts`, `api/mockData.ts`, `modules/chat/chat.service.ts`, `modules/chat/chat.routes.ts`, `tests/ops-support-desk.test.ts`)**: the queue heading is **Support Desk** with four clickable tinted-band KPI cards (**Open tickets** amber, **Waiting over 24h** rose, **Longest wait** violet, **Unassigned** green) fed by the server's `stats` computed over open `SUPPORT` tickets (scoped to `assignedStaffId` only for restricted staff); each shows `Since last week` with the 7-day change. The toolbar searches `Search subject or requester email…` (icon positioned inside `.support-search`) and filters by **All assignments** (`UNASSIGNED`, `MINE`) and **All statuses** (`OPEN`, `CLOSED`, sending `status=ALL` when cleared). The table lists single-line **Subject** (bold, ellipsized, full text in `title`), **Requester** (email only), **Status** (bold text only, no border/background pill), **Date** (day month year), **Waiting** (compact hours from the latest non-internal message with a full-date tooltip) and a per-row **Review** button. `table-layout: fixed` with percentage columns (24/9/14/11% and a 124px action column) keeps every column inside the card: long subjects and emails ellipsize instead of widening the table, and five open tickets fit a 1582×956 queue with no horizontal or vertical scrolling. At ≤768px the shared card-mode table lets the subject/email wrap again. Opening a ticket (or deep-linking via `focusId` into `focusedConversation` state, even when absent from the current queue page) mounts the `support-page` container with an explicit `ArrowLeft` **Back to Support Desk** breadcrumb link (returns to the queue and keeps the current filters) followed by `<requester email>`, subject with bold `Open`/`Closed` and red `Client awaiting reply since <date>` text, **Claim** (when unassigned) and **Close ticket** / **Reopen** actions; a wide left **Conversation** card (`.support-card.support-conversation`, pale-blue surface) renders sender + timestamp lines with solid emerald staff bubbles, and a narrower right column renders the clean **Requester** card (`Name`, `Email`, `Assigned to` showing `Unassigned` when unclaimed) and the rose **Still owed to the client** card when awaiting a reply. A sticky bottom composer (reserving 148px right clearance on desktop for the Ask Yekis launcher) holds `Type a reply…` in a bordered `AutoResizeTextarea` with file attachment, an `Internal note (staff only)` checkbox (reset when switching tickets) and an explicit **Send reply** / **Save note** submit button (`type="submit"`, IME-safe Enter via `isComposing || e.keyCode === 229`). `GET /api/v1/chat/admin/conversations` accepts `status`, `assignment`, `search`, `sort` (where `sort=waiting` ranks awaiting-reply tickets first by longest wait minutes before paging) and `conversationId`, enriches rows with creator `displayName`, per-row `waiting` and SLA state, and returns `stats`. The legacy split-messenger `.support-workspace`/`.support-thread-*`/`.support-bubble*` CSS was removed so a single set of bubble/composer rules styles the redesigned case. All `.support-*` CSS lives in the inline-size `support-page` container at the end of `ops-console.css` with 920/900/720/360/300px breakpoints and theme-safe `--tone-*` mixes; geometry is theme-invariant. Below 720px the composer scrolls statically and the case becomes one column. Realtime socket (`chat:new_message`, `chat:message`, `chat:new_conversation`) plus 15s polling fallback refresh both the thread and `focusedConversation`.
- **Dispute Mediation queue and case workspace (`DisputeQueue.tsx`, `ops-console.css`, `tests/ops-dispute-console.test.ts`)**: the queue heading is **Dispute Mediation** with four clickable tinted-band KPI cards (**Matching disputes** — the server total for the active filter, **On this page** — loaded rows with an `of <total>` chip, **Escrow in view** — the visible escrow sum, opening the Escrow workbench, **SLA breached** — toggling the breached-only view); because `GET /disputes/staff/queue` returns no weekly-stats block, each card's foot line explains the figure and a chip carries the filter state instead of a week-over-week delta. The toolbar searches client/freelancer email and filters by stage (**All stages**, human-labelled) plus refresh; the fixed-layout table lists **Dispute** (job + category), **Stage**, **SLA**, **Opened**, **Escrow** and a per-row **Review** button, and stages and SLA render as bold coloured text (no pills). Opening a case shows the `Dispute Mediation / <category>` breadcrumb, the job title with stage + SLA labels and the held escrow amount; the left column renders **Case** facts (category, opened, client, freelancer, disputed milestone), the pale-blue **Original Scope & Terms** card (scope text, disputed-milestone box, **View deliverable file** or an explicit no-deliverable note) and **Stage 2 — Evidence Statements** with side-coloured bubbles — client blue, freelancer violet, mediator emerald, internal notes an amber visual class; the right column renders **Mediation Resolution** (outcome buttons tinted by the side they pay, the feature-flagged partial-split slider, the server-authoritative settlement preview from `POST /api/v1/admin/disputes/:id/split-preview`, and the recommendation textarea) and **Case workflow** (claim, add evidence note, escalate stage, send to arbitration — the same stage and permission gates as before). A sticky **Decision** bar holds **Confirm Final Resolution** / **Record Arbitration Award** (stage 4) with the permission/stage hint and the `↑`/`↓` hotkey hint; `↑`/`↓` move between cases, and a deep-linked case that is not on the current page widens the stage filter once (there is no staff fetch-by-id route), ending in an explicit "could not be found" state. All `.dispute-*` CSS lives in the inline-size `dispute-page` container at the end of `ops-console.css` with 920/900/720/520/360/300px breakpoints and theme-safe `--tone-*` mixes; the desktop decision bar reserves 148px right padding for the floating Ask Yekis launcher and the queue reserves 56px bottom margin for the pager; below 720px the decision bar scrolls statically and the case becomes one column. The legacy dispute-only rules (`.scope-box`, `.milestone-box`, `.ev-chat`, `.ev-bubble*`, `.outcome-*`, `.calc*`, `.split-lbl`) were removed together with the split-pane `q-card`/`queue-detail` markup that used them; the shared workbench kit stays for the pages that still use it.
- **Financial, Receipts & KYC workbench rollout (`pages/Receipts.tsx`, `pages/KycQueue.tsx`, `pages/Contracts.tsx`, `pages/Payments.tsx`, `pages/Payouts.tsx`, `pages/Escrow.tsx`, `pages/Reconciliation.tsx`, `pages/WithholdingReports.tsx`, `pages/Reports.tsx`, `components/workbench.tsx`, `ops-console.css`, `tests/ops-financial-console.test.ts`)**: the two-screen workbench language (heading, four tinted-band KPI cards, icon search + stage toolbar, fixed-layout queue table with pager, case workspace with breadcrumb, cards and a sticky decision bar) is packaged once in `components/workbench.tsx` (`WbKpi`, `WbCheck`, `WbDoc`, `WbNotice`, `WbFact`) and a shared `.ops-wb-*` CSS section at the end of `ops-console.css`; every page is its own inline-size container (`container-name: ops-wb-page`, breakpoints 920/900/720/520/360/300px), uses `--tone-*` mixes only, keeps geometry theme-invariant, and the desktop decision bar reserves 148px right padding for the floating Ask Yekis launcher. **Receipts** (`GET /admin/topups`) opens with four cards (**Matching transfers**, **Pending on page**, **Pending value**, **Without a receipt**), a search/status toolbar and a case with the payer facts, bank-reference checks, receipt document tiles and the Approve/Reject decision bar (the `OpsActionModal` confirmation and `ui.refreshBadges()` wiring preserved). **KYC Reviews** (`GET /admin/kyc/*`) keeps the split document preview/compare (`.ops-wb-kyc-*`: tabs, image/PDF frame, card-vs-filled correction fields), the `UNDER_REVIEW / VERIFIED / REJECTED` decision set and the `Correct to match card` action. **Contracts**, **Payments**, **Payouts**, **Escrow**, **Reconciliation** and **WithholdingReports** follow the same queue → case shape: Contracts keeps the milestone/funding tables and the live `feeConfiguration` combined-fee line; Payments keeps the receipt/webhook viewer and the linked-workbench bar; Payouts keeps the gross → fee → WHT → net facts, the `payouts.settle` gate and the `CONFIRMED | FAILED | REVERSED` terminal lock; Escrow keeps `escrow.release`/`escrow.freeze` gates, the honest `railLabel`/`fundingCheckLabel` funding truth and the clearing-account notice (`1000-ASSET-TELEBIRR`, `1010-ASSET-CBE`, `1020-ASSET-MPESA`); Reconciliation keeps the provider-vs-ledger variance facts and exception CSV export; WithholdingReports keeps the ERCA filing reference flow, `Account 2050` references and the deferred-0% copy. **Reports** becomes a workbench dashboard: four headline KPI cards, a **Financial Totals (All-Time Verified)** fact grid (including `Platform fees (4000)` / `Disbursement fees (4010)`), chart cards on `.ops-wb-panel-grid`, and the live operational-queue table + `.ops-wb-queue-detail` panel routing into the authoritative workbenches. The auto-select-row-0 split-pane behaviour was dropped so each queue opens first (a selected case only falls back to the first row when it leaves the filtered set); `focusId` deep links still open the case directly. `Ledger.tsx` was aligned with the `origin/main` ledger workbench (`.ledger-*` design) and build-verified with this rollout. `tests/ops-financial-console.test.ts` guards the shared shell, queue/case/decision markers, the KPI grid, container queries, launcher clearance, theme-token discipline and the per-page permission gates.
- **Platform Ledger journal detail (`Ledger.tsx`, `ops-console.css`)**: the page renders a white `Ledger / <reference type> · <posted date>` breadcrumb/total strip, the journal description with bold text-only `Balanced`/`Unbalanced` status (`discrepancyMinor === 0`), a two-column body (`Journal entries` semantic table of real itemized `entries[]` debit/credit legs with a `Total` footer and a `References` card showing Journal ID, Source and Idempotency key on the left; `Current account balances` on the right) and a sticky action bar with permission-gated **Open reconciliation queue**, **Export CSV** and **View signed voucher**. Balances list every account without the old 12-card cap: core GL accounts use friendly labels (`Telebirr settlement`, `Milestone escrow pool`, `Commission revenue`, etc.), all `2100-USER-*` wallets roll into an `N user wallets (net)` row and negative wallets render individually in bold red. The journal select, debounced server search, `JOURNAL_TYPES` filter, refresh, pager, `focusId` deep-link effects, CSV exports and voucher viewer are preserved. `.ledger-*` rules live in the inline-size `ledger-page` container with 920/720/560/520px breakpoints; long labels use visual ellipsis with full text in the DOM/title, the rail collapses at 920px, tables stack to `data-label` rows below 560px, and the sticky bar becomes static below 720px with the same Ask Yekis launcher clearance as the report/risk decision bars.
- **Rule-compliant styling & Workspace parity**: Status indicators across all 23 console pages and `EvidenceViewer.tsx` render bold colored text via `<Pill>` (no translucent pill backgrounds), dark-mode rules remain color-only (evidence bubbles carry dark-safe `--tone-*` tokens, e.g. `.dispute-ev-internal`), and `Overview.tsx` shares the `.sh-subnav-bar`, `.sh-kpi-card`, `.sh-card`, and smooth SVG Bezier chart visual language of `MarketplaceShadcnDashboard.tsx`.
- **Member display-name synchronization (`userDisplayName.ts`, `memberDisplayName.ts`)**: `updateProfile()` (`PATCH /api/v1/users/me/profile`) updates `User.displayName` alongside `firstName` / `lastName`; `resolveUserDisplayName()` & `resolveMemberDisplayName()` prioritize filled `firstName` + `lastName` over blank strings or `"Telegram Member"` placeholders across `/api/v1/auth/me`, `/api/v1/users/:userId/profile`, `/api/v1/admin/users*` (also searching `firstName`, `lastName`, and `kyc.fullName`), `/api/v1/admin/contracts*`, `/api/v1/admin/staff`, `/api/v1/admin/gigs`, `FullPlatformApp.tsx`, and `Users.tsx` (`u.name.trim() || u.email`), with migration `20261202170000_backfill_user_display_names` backfilling existing accounts.
- **Full 24-page Ops Console UI, structure & wiring alignment**: Fixed all UI, accessibility, permission-gating, and backend-wiring gaps across every Operations Console page and shared component: `client.ts` (`isStaffApiPath()` covers `/api/v1/telegram/`, `/wallet/topups/:id/*`, `/disputes/:id/*` for interactive step-up auth), `opsList.ts` single-fetch debounced search, `opsApi.ts` / `financeAdmin.service.ts` / `operational.service.ts` / `featured.service.ts` / `topup.service.ts` query & enum alignment (`?q=` on reconciliation and audit logs, `status=ALL` on top-ups, `SkillCategory` + UCID/`404 USER_NOT_FOUND` on `/featured/staff/pin`, GL `4000`/`4010` ordering in `Ledger.tsx`, `rawWebhookPayload` + `deliverableUrl` + `staffRole` preservation), `EvidenceViewer` real signed URL fetches without synthetic `DEL-SHA256`/`PDF-SHA256`/`92.5%` strings, `OpsActionModal`/`ConfirmActionModal` `useId()` field IDs and confirmation dialogs across `DisputeQueue` (adding Stage 4 `awardDispute`), `Payouts`, `Escrow`, and `WithholdingReports`, plus rule-compliant iconless alert banners, dark-mode contrast tokens, and `focusId` deep-linking.

---

### 8.9 Multilingual Translation Framework

#### The frontend catalogue

`apps/frontend/src/i18n.ts` holds the four locales inline as TypeScript objects — there is no separate JSON or PO file.

| Property | Value |
|---|---|
| Languages | `en`, `am` (አማርኛ), `om` (Afaan Oromoo), `ti` (ትግርኛ) |
| Leaf keys per language | **598**, identical across all four (no missing, no extra) |
| Nested objects per language | 40 |
| Maximum depth | 3 (e.g. `workspace.jobs.status.SHORTLISTED`) |
| Top-level namespaces | `appName`, `tagline`, `nav`, `kyc`, `escrow`, `jobs`, `dispute`, `marketing`, `workspace` |

**There is no `t()` function.** `t` *is* the locale object, so usage is `t.nav.home`, `t.workspace.notifications.title` — 408 property-style usages and zero call-style usages across the frontend.

The exported API is `Language`, `LanguageInfo`, `SUPPORTED_LANGUAGES`, `translations`, `TranslationsType`, `isLanguage()`, `LanguageProvider` and `useI18n()`.

#### Choosing and persisting the language

1. Initial state reads `localStorage["yekis-language"]`; if that is not a supported language it falls back to `navigator.language` prefix matching, then to English.
2. `setLanguage()` writes the key, sets `document.documentElement.lang`, and fires `events.languageChanged()`.
3. **The server wins on login**: `FullPlatformApp.tsx` calls `setLanguage(me.languagePreference)` once per signed-in user session (`languageSyncedForUserIdRef`) when the profile says it is a supported language, rather than on every 60-second poll or workspace refresh.
4. The preference is stored server-side on `User.languagePreference` and persisted from both `LanguageSelector.tsx` (when signed in) and `SettingsWorkspace.tsx` via `PATCH /api/v1/users/me/profile`.

#### The bot catalogue

`apps/backend/src/modules/bot/locales/{en,am,om,ti}.json` — **243 flat keys** each, an identical key set across the four. `getBotTranslation(locale, key, params)` falls back to English and then to the raw key, and substitutes `{param}` placeholders.

These JSON files are runtime data, not TypeScript emit. `apps/backend/scripts/copy-locales.mjs` validates all four catalogues, their exact key parity and their string values before copying them into `dist/modules/bot/locales`; the compiled loader resolves that directory relative to its own module. The container-image CI job imports the compiled loader and requires real English help text, so a missing dictionary fails the image check instead of shipping a bot whose replies are raw keys. If no catalogue can be loaded at runtime, start-up logs the candidate paths and the missing-bundle failure mode explicitly.

The update pipeline is protected at two layers. A grammY API transformer inspects raw Bot API answers and retries a malformed-Markdown rejection once without `parse_mode`; it does not mask unrelated Bot API failures. Outside that transformer, an outer middleware boundary catches handler and middleware exceptions, logs only a redacted command/context summary, sends a plain-text apology, and acknowledges the update. This is required because grammY's `bot.catch` guards polling batches but the webhook adapter calls `handleUpdate()` directly; without the boundary, one exception becomes HTTP 500 and Telegram retries the same update forever.

`en.ftl` (Fluent format, 326 lines) is **dead** — only the JSON files are loaded.

`Yekis_translations.csv` at the repository root is a manual parity ledger (219 rows, with real translations in all three non-English columns). No code reads it.

Bot users choose a language from a keyboard; the handler stores it on `ctx.session.language` **and** on `User.languagePreference`.

#### Known gaps

- **Hardcoded copy is still widespread.** 25 of 131 `.tsx` files import the i18n module; the other **106** never touch it. An exact AST count (TypeScript's own parser) finds **1,974 hardcoded JSX text nodes**, of which **1,296** are in files that never import the i18n module — concentrated in the ops console (which is English-only by design). There is **no lint rule** forbidding raw literals, and no test that checks locale parity. Reproduce the figure with `node scripts/measure-frontend-i18n.mjs`.
- **Registration accepts all four platform languages.** `RegisterInput.languagePreference` is `z.enum(["am", "en", "om", "ti"])`, allowing users who select Oromiffa or Tigrigna to register without validation rejection.
- **The bot's auth middleware collapses the session language to am/en**, so a bot user who picks `om` or `ti` is silently switched back to English on the next inbound message. The same collapse applies to Telegram sign-ups.
- **No RTL support.** The platform is left-to-right only: `document.documentElement.dir` is never set, there is no RTL locale, no `[dir="rtl"]` rule and no logical-property migration. Ethiopic text renders in the same Latin-first font stack.
- `LandingPage.tsx` (977 lines) is **dead code** — the app imports `LandingPageV2`.

---

### 8.10 Real-Time WebSocket Infrastructure

#### The server

`apps/backend/src/lib/socket.ts` attaches a `ws` server to the same `node:http` server on the path **`/api/v1/ws`**.

**Authentication happens at the handshake and is re-checked continuously.** The token travels in the **query string** (`?token=…`) — there is no `Authorization` header and no `Origin` check, so the token is exposed in access logs, proxy logs and browser history. The handshake verifies the JWT and then calls the **same** `checkSessionIsUsable()` helper that backs `requireAuth`, so the two front doors cannot drift. A 30-second heartbeat re-runs it and closes the socket with `4003` if the account was suspended, deleted, or had its `sessionVersion` bumped (a role change, a staff suspension).

| Close code | Meaning |
|---|---|
| `4001` | Missing token, or a token with no subject |
| `4003` | `UNKNOWN_USER`, `GUEST_CONTACT`, `SUSPENDED`, `SESSION_REVOKED`, or a bad/expired signature |

**Message envelope** (server → client): `{ "event": "<name>", "data": <any>, "timestamp": "<ISO 8601>" }`.

**Channels** — exactly three namespaces: `user:{userId}` (granted on connect), `staff:alerts` (granted to staff) and `conversation:{id}` (client-requested, and **authorised** — a participant or staff, with the authorisation cached per socket and failing **closed** on a database error).

**Client → server actions:** `subscribe`, `unsubscribe`, `typing`, `read`. The client's 25-second `{action:"ping"}` has **no server branch** and is silently discarded; the server's own protocol-level ping is what actually detects a dead socket.

**Broadcast API:** `sendToUser`, `broadcastToChannel`, `broadcastToStaff`, `broadcastToConversation`.

#### The client

`apps/frontend/src/api/socket.ts` — a singleton `RealtimeSocketManager`.

| Behaviour | Detail |
|---|---|
| Connect | `connect()` no-ops when already open/connecting. The URL is built from `VITE_API_BASE_URL` or `window.location`, with `wss:` for an `https:` API base |
| No-connect cases | No token, a token starting with `demo-`, or ≥ 10 reconnect attempts |
| Reconnect | `min(1000 × 1.5ⁿ, 15000)` — 1.5 s, 2.25 s, 3.375 s … capped at 15 s, **hard-stopping after 10 attempts** and then giving up silently |
| On open | Resends every stored subscription, then starts the 25 s ping interval |
| On close | Clears the ping interval; reconnects unless the close was deliberate |

**Events consumed by the frontend:** `chat:new_message`, `chat:message`, `chat:typing` (ChatWorkspace and the guest widget); `chat:new_conversation` (Support Desk); `jobs:new` on the public `jobs` channel (FullPlatformApp prepends the brief and chimes for workers); `profile:updated` (ChatWorkspace patches the peer name/avatar in place); nine named `notify:*` events (FullPlatformApp); and two **wildcard** `notify:*` listeners that reload lists and trigger Web Audio cues via `apps/frontend/src/lib/soundEffects.ts` (NotificationCenter/notificationFeed, the ops NotificationBell). Audio cues are de-duplicated across the chat and notification listeners by `lib/notificationSoundLedger.ts` (a short-lived claim keyed on the message id), so one message never plays two chimes. Sound preferences (master enable, volume, per-category toggles) are persisted in `localStorage` (`yekis-sound-settings`) and managed from `SettingsWorkspace.tsx` and the `SoundToggle` header control.

The server's `connected` welcome frame and its `chat:read` broadcast have **no consumer**.

#### How the socket push relates to the notification queue

**The socket push comes from the BullMQ notification worker, not from the service layer.** The chain is:

```
service layer → notificationQueue.add(name, …) → notification.worker.ts
              → persist the in-app Notification row FIRST
              → then sendToUser(userId, `notify:${name}`, …)
```

Persisting first is deliberate: a client that refreshes immediately after the socket event can always find the row. The push is wrapped in a try/catch, so a socket failure never fails the job.

The socket push is **asynchronous and delayed by queue latency**. It reaches only open tabs; there is no server-side socket backlog, so a `notify:*` event emitted while the member is offline is not replayed over the socket. The durable paths are the `Notification` row and the browser Web Push attempt in the same worker job. The unread-digest worker retries a row that stayed unread (up to the configured cap), and the notification feed reconciles on an adaptive timer: 15 s while the socket is connected, 3 s if it is not, and 60 s while the tab is hidden — plus an immediate refresh on reconnect, on `visibilitychange`, and on every `notify:*` frame. The workspace snapshot still polls only while visible, and chat falls back to 2 s when the socket is down.

**Chat is the exception.** `chat.service.ts` emits `chat:message` / `chat:new_message` **synchronously in the request path** *and* enqueues a `new-message` notification job, so the transport can deliver the same message twice. The UI de-duplicates messages by id, and the shared sound ledger de-duplicates the chime. That `new-message` job writes the row, emits `notify:new-message` and pushes, but sends **no email** — chat email is the separate batched reminder described in §3.9/§3.10.

#### Known gaps

- **Guest-support sockets do not work.** Guest tokens are signed with a different secret, and the guest's `User` row is flagged `isGuestContact`, which the shared session check rejects. The guest widget therefore falls back to its 1.5-second poll. The guest-specific branches in the socket handler are unreachable dead code, and no test covers that path.
- **Only 9 of ~44 `notify:*` names are handled explicitly**; the rest only trigger the wildcard list reloads.
- **No `Origin` validation, no per-IP connection limit, no `maxPayload`.** The socket transport is also outside the HTTP rate limiter.
- **Authorisation caching is never invalidated.** A staff member demoted mid-session keeps read access to the conversations they were authorised for earlier in that socket's life.
- There is no presence model and no read-receipts channel. The only topic channels are `user:<id>`, `staff:alerts`, `conversation:<id>` and the public `jobs` channel.

---

### 8.11 The Workspace Schedule Calendar (Gregorian & Ethiopian Fiscal)

`apps/frontend/src/components/dashboard/CalendarScheduleView.tsx` renders the
**Milestone, Payout & SLA Schedule** card on the client workspace dashboard
(Dashboard 2 → Calendar tab) and in the operations console overview. It is the
only place in the platform where a *date* is a first-class business object: it
tracks contract deadlines, escrow release windows, proposal cut-offs and
compliance SLA checkpoints, and it lets a user schedule a new one.

#### Two calendar systems, one event store

The calendar ships in **two modes over the same event data**:

| Mode | Grid | What the user sees |
|---|---|---|
| **Gregorian** | The familiar month grid | The Gregorian day number, the month title, and — under it — the fiscal context (`EFY 2019 E.C. · Q2`) |
| **Ethiopian Fiscal** | The Ethiopian (E.C.) month grid — 13 months, Pagume included | The E.C. day number, the Gregorian date under it, the E.C. month title (`Tikimt 2019 E.C.`), and its Gregorian span (`Oct 11 – Nov 9, 2026`) |

Switching modes **keeps the selected date** — the E.C. month containing the
selected Gregorian date is opened — so no context is lost. Events are always
stored as Gregorian `YYYY-MM-DD` strings, so both modes index the same
`Map<date, ScheduleEvent[]>`.

#### The Ethiopian fiscal year

The Ethiopian fiscal year runs **Hamle 1 → Sene 30** (about 8 July → 7 July)
and is **labelled by the E.C. year in which it ends**: EFY 2019 is Hamle 1,
2018 E.C. (8 July 2026) through Sene 30, 2019 E.C. (7 July 2027), which is why
the bar also shows the Gregorian label `2026/27`.

Fiscal quarters group the twelve regular months three at a time, with the
epagomenal days of Pagume falling inside Q1:

| Quarter | E.C. months | EFY 2019 (Gregorian) |
|---|---|---|
| Q1 | Hamle – Meskerem | 8 Jul 2026 – 10 Oct 2026 |
| Q2 | Tikimt – Tahsas | 11 Oct 2026 – 8 Jan 2027 |
| Q3 | Tir – Megabit | 9 Jan 2027 – 8 Apr 2027 |
| Q4 | Miyazya – Sene | 9 Apr 2027 – 7 Jul 2027 |

The fiscal bar shows the four quarters with the number of matching items and
their ETB total; clicking a quarter jumps the grid to that quarter's first
month and selects its first scheduled item.

#### The conversion engine — `kenat`

`apps/frontend/src/lib/ethiopianCalendar.ts` is the only place that converts
between calendars. The arithmetic is **kenat** (`kenat@4`, MIT, zero runtime
dependencies): `toEC` / `toGC` own the Ethiopic ↔ Gregorian conversion, the
13-month year and the Pagume leap rule (`year % 4 === 3`), and kenat's Amharic
month names are reused for the Ge'ez labels. Fiscal arithmetic — the
Hamle–Sene year, its quarters and the Gregorian range labels — is Yekis code
on top of it, because a fiscal year is a business concept rather than a
calendar one.

Two properties are deliberate:

- **Calendar dates are not instants.** Every conversion is date-only; Gregorian
  display strings are formatted with `Intl.DateTimeFormat` pinned to `UTC`, so
  a date never drifts with the viewer's timezone.
- **The fiscal-year label is derived, never stored.** There is no second date
  field on a schedule event, and no way for the two calendars to disagree.

#### What the user sees on a selected day

The agenda inspector shows the selected date in three forms — Gregorian
(`October 21, 2026`), E.C. (`Tikimt 11, 2019 E.C.`) and Ge'ez (`ጥቅምት 11,
2019 ዓ.ም.`) — plus the fiscal period it belongs to (`EFY 2019 E.C. · Q2`,
`Tikimt–Tahsas`, and the quarter's Gregorian range). The scheduling sheet
previews the same three values for the date being entered, so the E.C. date is
known *before* the deadline is committed.

#### Known gaps

- **The fiscal quarter definition is a Yekis convention**, not a statutory
  filing rule. Ethiopia's fiscal year (Hamle 1 – Sene 30) and the era are
  settled; the quarterly grouping used here is the twelve regular months
  taken three at a time, with Pagume absorbed into Q1. Anything that must
  reconcile with a Ministry of Finance or ERA filing needs the accountant's
  own quarter boundaries.
- **The calendar is client-state only.** `ScheduleEvent` rows are derived in
  the browser from milestones, jobs, escrows and KYC queues; scheduling a
  deadline updates the in-memory list, and there is no API that persists a
  calendar item.
- **No holiday awareness.** The grid marks nothing for public or religious
  holidays. kenat ships a Bahire Hasab holiday engine that this view does not
  yet use.

### 8.12 The Workspace Dashboard: Only the Account's Own Records

> For the complete widget-by-widget reference of everything the Dashboard shows and executes across Executive Analytics, Work Pipeline (Table, Kanban, Calendar), Featured Talent, and Quick Jump for Clients, Freelancers, and Dual-Role accounts, see [docs/DASHBOARD_CONTENTS_REFERENCE.md](./DASHBOARD_CONTENTS_REFERENCE.md). For the Staff & Admin Operations Console Command Center (`Overview.tsx`), see [docs/ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md](./ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md).

The workspace dashboard (`apps/frontend/src/components/dashboard/`) is the
first thing every signed-in account sees. It shows four KPI cards, two
financial charts, an escrow ledger, a milestone kanban board and a schedule.
Every number on that surface comes from the signed-in account's own records.

That sentence is a contract, and it was broken twice.

**Half of the surface was fabricated.** `ShadcnCharts.buildLiveTimeSeries()`
used to end with a synthetic curve: a floor of ETB 48,000, a hand-tuned
profile per time range, and a payment-rail split that was a fixed percentage
of the total. The KPI cards carried literal trend strings (`+18.4%`, `+24.2%`,
`98.2% on-time`, `+5 this week`). A brand-new account with an empty
database therefore saw a populated dashboard describing activity that had
never happened to it and never would.

**The ledger described other people.** `MarketplaceShadcnDashboard` carried a
`CONTRACT_META_MAP` that attached a fixed counterparty (`"Hanna Tadesse"`,
`"dawit.mekonnen@ethio-digital.et"`), a made-up contract title, a category
and a payment rail *chosen by row index* to every milestone whose contract id
was not in the map. The map only matched demo ids, so in production every
real row fell back to the demo values.

The fix, and where each fact now comes from:

| Fact on the dashboard | Source | Behaviour when there is no history |
|---|---|---|
| Wallet balance | `GET /api/v1/escrow/wallet` | `ETB 0` |
| Escrow protected | `GET /api/v1/escrow/milestones` (funded states) | `ETB 0` |
| Active milestones | `GET /api/v1/escrow/milestones` | `0` |
| Contract title, category, parties | `milestone.contract` (title, category, `clientName`, `freelancerName`) | The contract id prefix |
| Counterparty | `milestone.counterparty` (the API resolves the *other* party) | `Unknown counterparty` |
| Payment rail | `milestone.paymentRail` (`null` for wallet-funded and unfunded milestones) | `Wallet` / `Not funded` |
| Funding timestamp | `milestone.fundedAt` (payment transaction, else the escrow-funding ledger journal) | `null` until funded |
| Cash-flow buckets | `fundedAt` and `releasedAt`, bucketed per range | Zero, and the chart shows an empty state |
| Rail mix | Escrow funding by rail plus approved wallet top-ups by rail | Zero, and the chart shows an empty state |
| Wallet trend | Approved top-ups, current 30d vs prior 30d | "No prior 30d baseline" — never a number |
| Escrow trend | Escrow funded, current 30d vs prior 30d | "No prior 30d baseline" |
| On-time rate | Released milestones with `releasedAt <= dueDate` | "Nothing settled yet" |
| Jobs | `GET /api/v1/jobs/mine` for a client, `GET /api/v1/jobs` for a freelancer | `0`, with the matching empty state |

Two rules follow from this table and are enforced by the code:

1. **No derived fakes or client fee math.** `dashboardData.ts` ships zero demo fixtures, `FeaturedCarousel.tsx` ships zero `DEMO_TALENTS` (rendering empty/retry states + server-persisted `SavedTalent` bookmarks), landing/case-study pages strip fabricated testimonials and client claims, and all fee rows read server-computed amounts alongside `GET /api/v1/escrow/fee-config` (`0%` client surcharge; `7% + 0.5%` freelancer deduction shown only to freelancers).
2. **Authoritative top-up & onboarding state.** `GET /api/v1/wallet/topups/methods` reports whether Telebirr instant checkout is genuinely configured (`telebirrInstantLive`), so `BrowserWallet` defaults cleanly to Manual Transfer when offline and shows an explicit submission timeline without unverified turnaround promises. Dual-role (`BOTH`) accounts default to `CLIENT` behind a 2-way `Client`/`Freelancer` toggle (migrating stored `BOTH`). First-run Clients (`hasActivity === false`) see `FirstRunChecklist` first (`Verify identity → Post a job → Add funds → Review proposals → Fund your first milestone`, with bold amber `Waiting for approval` when a pending top-up exists and an explicit notification promise because KYC review / top-up approval SLAs are not yet configured in `env.ts`), while KPIs, charts, and empty lists remain hidden until real activity exists; once active, Client Home prioritizes `Needs your attention`, `Active contracts`, `Your open jobs`, compact KPIs (`Wallet balance`, `Held in escrow`), `Verified freelancers`, and collapsible code-split `Insights` (loaded only when settled/approved records exist). Pipeline tabs (**List**, **Board** with dedicated `DISPUTED_REFUNDED` column when active, **Calendar** with `kenat` lazy-loaded) use single clean empty states when empty.
3. **A percentage needs a denominator.** `periodChange()` returns `null`
   when the prior window is empty, and the KPI cards print a sentence instead
   of a rate. An account with one day of history gets "No prior 30d
   baseline", not "0.0%".

**Which jobs belong to whom.** A freelancer competes for open marketplace
jobs; a client hires against jobs they posted. The dashboard previously
showed both roles the marketplace list, so a client saw other clients' jobs
under the heading "Your open jobs". The workspace now loads
`GET /api/v1/jobs/mine`, `GET /api/v1/contracts`, and `GET /api/v1/chat/conversations` alongside the marketplace feed and gives each role
the list and action signals that belong to it.

**Home attention actions land on their exact record.** Clicking an action in the **Needs your attention** strip no longer drops the member at the top of a destination page. `MarketplaceShadcnDashboard` carries the target id (`contractId`, `jobId`, or milestone `id`; messages resolve to the first unread conversation in `FullPlatformApp.tsx`), and the workspace stores it in `focusContractId`, `focusMilestoneId`, `focusJobId`, or `initialConversationId`. `ContractsWorkspace`, `EscrowWorkspace`, `JobsWorkspace` (Proposals hiring pipeline), and `ChatWorkspace` mark the matching element with `.sh-focus-target` and `data-focus-target`, then `useFocusTargetScroll()` (`apps/frontend/src/utils/focusTargetScroll.ts`) awaits `scrollFocusTargetIntoView(element)` once the async list renders that id — calling `scrollIntoView({ behavior: "smooth" | "auto", block: "center", inline: "nearest" })` directly with no polling and choosing instant `"auto"` under `prefers-reduced-motion: reduce`. `shadcn-dashboard.css` defines dedicated `--sh-focus-lemon: #d8f36b` tokens (leaving `--color-lime` semantics untouched) and mixes the lemon colour at low opacity (20% light / 14% dark) for background, border, ring and glow; the dark override changes only colour properties, and the `opacity`/`transform` settle animation exists only inside `@media (prefers-reduced-motion: no-preference)`. Chat clears its highlight when a thread is selected, and tab switches clear stale `focusJobId`/`focusMilestoneId`. In the browser wallet's Manual Transfer panel, the `Selected: …` strip's **Copy account** button uses `.bw-copy-account` (`index.css`): base-rule geometry with `--color-primary-light` background and `--color-primary` text/icon, matching the Mini App's `.mini-pay-copy` treatment without theme-conditional shape rules or hardcoded colours.

**Home attention actions scale from their card, not the viewport.** `.sh-attention-strip` is an inline-size query container (`container-name: attention-strip; container-type: inline-size`). At container width `≤680px`, its `.sh-row-action-btn` and `.sh-btn.sh-btn-compact` actions use `cqi`-based `clamp()` values for `min-height`, inline padding, gap, font size and arrow size (28–40px visual height), while `height` remains `auto` for text scaling. The wrapped `.sh-compact-row-right` group uses `margin-left: auto` and `justify-content: flex-end`, and the amount/action children can wrap to avoid overflow. On coarse pointers a transparent `::after` expands the hit area to 44px without changing the visible pill height; wide cards keep the existing desktop/tablet button sizes. Geometry remains theme-invariant because these rules live outside the color-only theme blocks.

**The operations console follows the same real-data rule.** `pages/ops/pages/Overview.tsx`, `Reports.tsx`, and `WithholdingReports.tsx` aggregate real payment, payout, escrow, and ERCA period records (syncing with `ShadcnLayoutContext` for `dashboardVariant` and `opsSubTab`) and render `.sh-chart-empty` / empty states when a window has no activity instead of synthetic multipliers, fallback arrays, or mocked contractor splits.

**Regression coverage.** `apps/backend/tests/escrow-milestone-ledger.test.ts`
pins the API half: an outsider sees nothing, the client sees the freelancer
as the counterparty and vice versa, a rail-funded milestone reports its rail
and a wallet-funded milestone reports no rail but a real funding timestamp.
`apps/frontend/tests/home-attention-focus.test.tsx` pins the attention
destination half: exact id routing for proposals, signatures, reviews,
overdue payments, freelancer deliveries and unread messages; scroll promise
awaiting and reduced-motion `"auto"`; highlight/scroll on the contract card,
milestone row, hiring brief and chat thread; highlight clearing on thread
selection; and the lemon tokens, dark colour-only override, motion gating and
reduced-motion block in `shadcn-dashboard.css`.

---

### 8.13 Yekis Guide: Contextual Help, Interactive Tours & Progress Isolation

* **Purpose:** A lightweight, non-intrusive guidance layer integrated into `FullPlatformApp.tsx` that helps users learn all 12 marketplace modules without altering existing layouts, routes, or business logic.
* **Components (`apps/frontend/src/components/guide/`):**
  - `GuideContext.tsx` & `guideStorage.ts`: Provides user- and tenant-scoped persistence (`yekis:guide:v1:<tenantId>:<userId>`), anti-flicker server hydration (`GET /api/v1/users/me/guide-progress`), atomic mutations (`PATCH /api/v1/users/me/guide-progress`), and full resets (`DELETE /api/v1/users/me/guide-progress`), backed by nullable `User.guideProgress` (`JSONB`) in Postgres and mirrored in offline `mockData.ts`.
  - `GlobalHelpMenu.tsx`: Mounts a Help icon button in `.sh-topbar-right` offering **Take a Product Tour** (or Restart), **Explain This Page**, **Browse Help Documentation**, **Keyboard Shortcuts**, and **Contact Support** inside collision-aware popovers and native `<dialog>` modals (`closedby="any"` + pointer-bounds fallback), plus the dismissible `FirstVisitWelcomeBar`. Also triggered via `Shift+?` outside inputs.
  - `ProductTourOverlay.tsx`: Renders a 4-pane blurred spotlight overlay (`backdrop-filter: blur(7px)` over `.yk-tour-backdrop-pane` / `.yk-tour-backdrop-full`, keeping the target sharp inside the cutout) paired with a minimal chat-bubble callout featuring a directional speech tail (`.yk-tour-bubble-tail` positioned via `data-placement` and clamped `--tour-tail-offset`), motion-safe entrance pop & ring/beacon emphasis, step dots, `ResizeObserver`/`MutationObserver`, scroll/resize listeners, viewport-aware collision flipping (`computeOverlayPosition`), keyboard navigation (`Esc`, `Left Arrow`, `Right Arrow`), graceful skipping of unmounted/optional targets, and role filtering via `filterTourStepsForRole()`. Dashboard KPI guidance focuses on a single KPI card (`[data-tour="dashboard-kpi-primary"]`, with `[data-tour="dashboard-kpis"]` fallback).
  - `ContextualHelpTrigger.tsx`: Compact `?` buttons placed beside complex components (Dashboard KPIs, Cashflow & Rail Mix charts, Pipeline Stages, Kanban Board, Operations Data Table, Ethiopian Fiscal Calendar, Wallet withdrawals/top-ups, Escrow actions, Contracts, Job publishing, Proposals pipeline, Disputes, Fayda KYC) showing Feature Name, What it does, Why it is useful, and a deep link to the searchable documentation modal. The open popover is scoped to the trigger instance (`useId()`) that activated it — `GuideProvider` holds `{ helpId, triggerId }` and exposes `openContextualHelp()` / `closeContextualHelp()` — so the headings that share one item (Wallet withdrawals and top-ups, Proposals pipeline and my proposals) never show two copies of the same card at once; `Esc`, outside pointerdown, module navigation, tour start, and opening the documentation modal all dismiss it.
  - `SettingsWorkspace.tsx`: Includes a **Yekis Guide & Onboarding Tours** management card in **Preferences & Localization** showing per-module status (Completed / Skipped / Not started), individual Start/Restart actions, and **Reset Onboarding Progress**.

---

## 9. Platform Section-by-Section Functional Reference

This section provides a plain-English description of every user-facing section of the Yekis platform — what it does, how it works technically, and which parts of the codebase power it.

---

### 9.1 Landing Page & Marketing Shell

**What it does:** Public-facing marketing site showcasing the platform's value proposition, pricing, FAQs, and the complete Privacy Policy and Terms of Service. Its shared header follows the AFRO-TECH public-site pattern while preserving Yekis navigation, authentication, language, and theme controls.

**How it works:**
- Served by `FullPlatformApp.tsx` when the user is unauthenticated and `showLanding = true`.
- `LandingPageV2.tsx` (imported as `LandingPage` in `FullPlatformApp.tsx`) renders the public landing experience (Hero, the "Make ideas visible." `HandWrittenTitle` banner directly beneath the Hero, Escrow, 6-card 3x2 skewed glass Expertise grid that becomes a compact two-column tile grid at 640px, with the mobile hero CTA pair hidden below 767px because the fixed bar carries both actions backed by `EXPERTISE_CARD_SLOTS` and 4-locale `t.marketing.categories` copy with kicker/title/hairline divider/specialties, desktop cascade stagger, staggered spring loading entrance + divider draw + light sweep transitioning into ambient float & orb drift motion paused offscreen, hover unskew/lift + specular shine, compact `Let's Build` outro band below, plus About, Final CTA, and Footer V2) without an inline FAQ block; FAQs live on the dedicated `FAQPage.tsx` subpage reachable via the header, footer, and direct `#/faq` / `/faq` / `#faq` routes.
- The four-step escrow stage keeps its topic copy in a `.stage-copy` column beside the 3D icon at every breakpoint. Below 960px the pin uses a compact `auto minmax(0, 1fr)` grid, `overscroll-behavior: auto`, and a bottom pad that reserves `MobileCTA`, so touch scrolling chains to the document instead of dying inside the pinned panel.
- `MarketingHeader.tsx` renders a fixed opaque bar with a Space Grotesk wordmark, underline navigation, the current-page state, language and theme controls, and authentication actions. At 1024px and below, navigation and the secondary preferences move into a 290px right drawer.
- `FAQPage.tsx` renders a compact hero, unified live search (`/` shortcut), topic filter buttons (`All`, `Getting Started`, `Escrow & Safety`, `Payouts & Fees`, `Disputes`, `Fayda & Tax`), live result count, expand/collapse-all control, cross-category empty-state recovery, and non-exclusive native `<details>`/`<summary>` accordions (supporting browser Find-in-page), followed by SLA covenants and live support / signup CTAs.
- `PrivacyPage.tsx` and `TermsPage.tsx` define the complete version 1.1 legal content and delegate layout to `LegalDocumentPage.tsx`. The shared shell provides breadcrumbs, document metadata, a linked table of contents, numbered sections, and responsive layouts. The text is grounded in the implemented seven-day release and cooling-off windows, the 7% platform commission + 0.5% payment/disbursement provider fee (7.5% all-in, freelancer nets 92.5%, 0% client surcharge) fee model, consent-aware analytics, data-subject export/erasure, ten-year retention for the records law requires, and the Privacy Policy sharing section's disclosure that YekisBot sends redacted policy questions to the configured hosted AI provider. External counsel approval remains outstanding.
- Includes a `CookieBanner.tsx` for GDPR-style consent and a `MobileCTA.tsx` encouraging mobile users to open the Telegram Mini App.
- Navigation to sub-pages (FAQ, Fees, About, Case Studies, Privacy, Terms) updates `marketingPage` state and synchronizes URL hash routes (`#/faq`, `#/fees`, etc.) via `HashRouter` so direct links, reloads, and browser Back/Forward navigation work cleanly.

**Files:** `MarketingHeader.tsx`, `LandingPageV2.tsx`, `LandingPage.tsx`, `FAQPage.tsx`, `FeesPage.tsx`, `LegalDocumentPage.tsx`, `PrivacyPage.tsx`, `TermsPage.tsx`, `AboutPage.tsx`, `CaseStudiesPage.tsx`, `CookieBanner.tsx`, `MobileCTA.tsx`

---

### 9.2 Authentication (Registration & Login)

**What it does:** Lets users create accounts (with mandatory age gate ≥ 18 and consent collection) and log in via email/password or Telegram.

**How it works:**

*Registration:*
1. User fills form: `firstName`, `lastName`, `email`, `phone`, `dateOfBirth`, `role`, `password`.
2. Frontend calls `api.register(payload)` → `POST /api/v1/auth/register`.
3. Backend validates `dateOfBirth` (must be ≥ 18 years), hashes password with Argon2, creates `User`, `Wallet`, `KycRecord`, and `ConsentRecord` records in one atomic Prisma transaction.
4. Returns `{ accessToken, refreshToken, user }`.

*Login:*
1. User enters `email` + `password` → `api.loginWithMobile()` → `POST /api/v1/auth/login`.
2. Backend verifies Argon2 hash, returns JWTs.

*Telegram Login (TMA):*
1. Telegram passes `initData` (HMAC-SHA256 signed) to the Mini App on open.
2. Frontend sends to `POST /api/v1/auth/telegram { initData, role }`.
3. Backend verifies HMAC using `BOT_TOKEN`, checks `auth_date` freshness (< 24h), upserts user by `telegramUserId`.

**Files:** `FullPlatformApp.tsx` (forms), `apps/backend/src/modules/auth/auth.routes.ts`, `auth.service.ts`, `telegram.service.ts`

---

### 9.3 KYC Verification

**What it does:** Progressive identity verification in three tiers that unlocks different platform capabilities.

**How it works:**

| Tier | Requirement | Unlocks |
|---|---|---|
| Tier 1 | Fayda National ID photo + selfie + personal details | Posting jobs, bidding on proposals, signing contracts |
| Tier 2 | TIN certificate or Business Registration | Reduces withholding from 30% to 3% (Phase 4). Withdrawals are already open at Tier 1 |
| Tier 3 | Enhanced due diligence (PEP / high volume) | Continued operations for flagged accounts |

*Document Upload Flow:*
1. User uploads ID photo/selfie via `BrowserVerification.tsx` → `api.submitFreelancerFaydaSelfie(formData)` → `POST /api/v1/kyc/fayda-selfie` (multipart).
2. Backend stores file in the **private, server-side-encrypted object-store bucket** via `lib/objectStore.ts`, creates `KycDocument` record with storage path. On a developer machine the bucket is served by `s3rver` (`pnpm --filter backend s3:dev`, data under `.s3-dev/`) rather than a MinIO container: every operation the backend issues is server-side S3 (Put/Get/Delete + presigned GET), so an S3-compatible endpoint is the whole contract. s3rver accepts one fixed access key (`S3RVER`), verifies no signature and must stay bound to `127.0.0.1`.
3. Backend calls Fayda API (stubbed) for biometric deduplication and PEP client for sanctions screening.
4. `KycRecord.status` moves to `UNDER_REVIEW`.

*Staff Review:*
1. Compliance Officer sees submission in `KycQueue.tsx` → `GET /api/v1/kyc/admin/queue`.
2. Staff opens encrypted document via temporary presigned URL → `GET /api/v1/kyc/admin/document-url/:docId`.
3. Staff makes decision → `POST /api/v1/kyc/admin/review/:id { decision: "VERIFIED" | "REJECTED" }`.
4. Backend writes immutable `KycReviewEvent`, updates `User.cachedKycTier`, sends notification.

*KYC Hard-Block:*  
`apps/backend/src/middleware/hardBlock.ts` (`requireKycVerified`) is applied as route middleware. Any request to a tier-gated route without sufficient KYC returns `HTTP 403 { error: "KYC_REQUIRED" }` before the route handler executes.

**Files:** `BrowserVerification.tsx`, `KycQueue.tsx`, `apps/backend/src/modules/kyc/`

---

### 9.4 Jobs & Proposals

**What it does:** The marketplace procurement layer — clients post jobs, freelancers bid with proposals, clients accept the best bid, atomically creating a contract.

**How it works:**

*Post a Job (Client):*
1. Client fills job brief: `title`, `category`, `description`, `budgetMin`, `budgetMax`, `deadline`, `proposedMilestones`.
2. `api.createJob(payload)` → `POST /api/v1/jobs`.
3. Job created with `status: "OPEN"`. Visible in public job listings.

*Browse & Bid (Freelancer):*
1. `api.getJobs({ status: "OPEN" })` → `GET /api/v1/jobs` with optional category/budget filters.
2. Freelancer writes `coverLetter`, sets `quotedAmountMinor`, `estimatedDays`, `milestoneBreakdown`.
3. Optional attachments: each file is uploaded first (`api.uploadProposalAttachment` → `POST /api/v1/jobs/:id/proposals/upload`), which returns the storage path and the file's name, type and size. A failed upload fails the submission — the form never claims a file was attached when the store did not take it.
4. `api.submitProposal(payload)` → `POST /api/v1/jobs/:id/proposals`.
5. Backend enforces: Freelancer ≠ Job Client (anti-self-bidding), Tier 1 KYC required, one proposal per job per freelancer, and every attachment path must have been uploaded by this freelancer for this job.

*Seeing the attachments:*
- Both sides of a proposal see the attached files as named chips (`dawit-cv.pdf`), on the client's proposal pipeline and on the freelancer's "My Submitted Proposals" list.
- Opening a chip fetches the file through `GET /api/v1/jobs/proposals/:id/attachments/:index` with the session token and opens it as a blob — the bucket is private, so there is no public file URL. Only the proposal's freelancer and the job's client may open it.

*Counter-Offer (Client):*
1. Client can propose modified amounts/timelines → `POST /api/v1/jobs/proposals/:id/counter`.
2. Freelancer sees counter-offer and can accept or decline.

*Accept Proposal (Client → Contract Creation):*
1. Client clicks Accept → `POST /api/v1/jobs/proposals/:id/decision { decision: "ACCEPTED" }`.
2. Backend executes in a **Serializable isolation Prisma transaction**:
   - Winning proposal → `ACCEPTED`
   - All other proposals → `REJECTED`
   - Job → `IN_PROGRESS`
3. After that transaction commits, `contracts.service.ts:createContractFromProposal()` creates the `Contract` + `Milestone` records and renders/uploads the Service Agreement PDF. A failed upload does **not** cancel the contract — the row is always written and the PDF is regenerated the next time a party opens it (§3.4, Flow 2).
4. Accepting is idempotent: a client that retries gets the same contract back instead of a conflict — and an acceptance whose contract was never written is repaired by that retry, by `GET /api/v1/contracts`, by `GET /api/v1/jobs/proposals/mine`, or by the start-up sweep.

*The next step after acceptance (both sides):*
- Accepting creates the contract — it does not start the work. Both parties still have to sign it, and the client still has to fund the first milestone into escrow.
- The accepted proposal therefore says so: the client's pipeline row shows "Contract created — next step" with an **Open contract** button; the freelancer's proposal row shows "You got the job — next step" with the same button. The button opens the Contracts workspace focused on that contract.
- The freelancer is also told out of band: the `proposal-accepted` notification carries the `contractId`, so clicking it lands on the same record.

**Anti-Circumvention (Direct Messages):**  
All in-thread messages pass through `circumvention.middleware.ts` which strips or blocks content matching phone numbers (Ethiopian/international formats), Telegram handles (`@username`), and external payment keywords (M-Pesa, bank account patterns).

**Files:** `WorkflowWorkspace.tsx` (JobsWorkspace), `apps/backend/src/modules/jobs/`

---

### 9.5 Contracts & Digital Signing

**What it does:** After a proposal is accepted, both parties must digitally sign the legally binding Service Agreement PDF before any money moves.

**How it works:**

1. Contract is created with `status: "ACTIVE"` and both `clientAcceptedAt = null`, `freelancerAcceptedAt = null`.
2. PDF service agreement is generated using `pdf-lib` from `serviceAgreement.template.ts`, stored in the encrypted object store, path saved in `Contract.documentStoragePath`. Characters the standard PDF fonts cannot encode (Amharic, emoji) are replaced rather than thrown on, and the contract row exists even when this upload fails — `GET /api/v1/contracts/:id/document` re-renders and uploads the PDF on demand and answers `503 DOCUMENT_UNAVAILABLE` if the store is still unreachable (§3.4, Flow 2).
3. Each party signs independently → `POST /api/v1/contracts/:id/accept`.
4. Backend records timestamp on `clientAcceptedAt` or `freelancerAcceptedAt`.
5. **When both have signed (fully executed):**
   - Backend checks if client wallet has sufficient balance for all milestone charges. The client pays **no deposit surcharge** (`PLATFORM_FEE_RATE_CLIENT = 0`); the flat 7% platform fee plus a 0.5% payment/disbursement provider fee are deducted from the freelancer's release.
   - If sufficient: atomic transaction deducts wallet balance and sets all milestones to `ESCROW_HELD`.
   - If insufficient: notification queued asking client to top up.
6. Contract is now `FULLY_EXECUTED` and work can begin.

**Contract Completion:**  
`checkAndUpdateContractCompletion()` is called after each milestone release. When all milestones are in a terminal state (`RELEASED`, `REFUNDED`, `PARTIAL_REFUND`), contract transitions to `COMPLETED`.

**Files:** `WorkflowWorkspace.tsx` (ContractsWorkspace), `apps/backend/src/modules/contracts/`

---

### 9.6 Escrow & Milestone Management

**What it does:** The core financial safety mechanism. Client funds are held in escrow until freelancer delivers work and client approves. Provides automatic release if client doesn't respond within 7 days.

**How it works:**

*Escrow States (full lifecycle):*

```
PAYMENT_PENDING → ESCROW_HELD → SUBMITTED_FOR_REVIEW → RELEASED
                                       ↓
                                   DISPUTED → RELEASED / REFUNDED / PARTIAL_REFUND
```

*Funding (Wallet-First):*
1. Client clicks "Fund" on a milestone → `api.fundMilestoneFromWallet(milestoneId)` → `POST /api/v1/escrow/fund-from-wallet`.
2. Backend atomic transaction: `Wallet.balanceMinor -= clientTotalCharge`, `Milestone.escrowState = "ESCROW_HELD"`.
3. Notification sent to freelancer: work can begin.
4. TMS `runPostFundingChecks()` runs asynchronously (structuring check).

*Delivery Submission (Freelancer):*
1. Freelancer completes work, clicks Submit → `POST /api/v1/escrow/milestones/:id/submit`.
2. Milestone → `SUBMITTED_FOR_REVIEW`, `autoReleaseAt = now + 7 days`.
3. BullMQ schedules two jobs: `warn` (fires at day 4) and `release` (fires at day 5).

*Manual Client Approval:*
1. Client reviews delivery, clicks Release → `POST /api/v1/escrow/milestones/:id/accept`.
2. Fee calculation: 7% platform fee + 0.5% provider fee deducted (withholding tax held at 0% for MVP).
3. Net amount (92.5%) credited to `Freelancer.wallet.balanceMinor`.
4. Scheduled BullMQ release jobs cancelled.

*Auto-Release:*  
If client takes no action in 7 days, `autoRelease.worker.ts` calls `releaseMilestoneFunds()` automatically, crediting the freelancer's wallet.

**Financial Formula:**

| Party | Charge |
|---|---|
| Client pays | `Milestone Amount` (0% deposit surcharge) |
| Freelancer receives | `Milestone Amount − 7% platform fee − 0.5% provider fee` (92.5% net payout) |
| Platform retains | 7% platform commission + 0.5% payment/disbursement provider fee (7.5% all-in) |

**Files:** `WorkflowWorkspace.tsx` (ContractsWorkspace milestones tab), `apps/backend/src/modules/escrow/`

---

### 9.7 Wallet & Manual Top-Up

**What it does:** The in-platform ETB ledger. Users deposit money by paying to a Yekis corporate bank account and uploading a receipt. Staff verify and credit the wallet. Clients use wallet balance to fund milestone escrow.

**How it works:**

*Instant Checkout & Manual Verification Fallback (Client):*
1. On the Instant Checkout tab (`BrowserWallet.tsx` / `App.tsx`), selecting Telebirr calls `POST /api/v1/wallet/topups/checkout`, which creates a `WalletTopUp { status: "CHECKOUT_PENDING" }` record and returns `{ topUpId, redirectUrl, providerTransactionId }` (`redirectUrl` is `null` in uncredentialed local development). CBE Birr and M-Pesa route straight to Manual Transfer because their merchant APIs are disabled (`PROVIDER_NOT_AVAILABLE`).
2. `BrowserWallet.tsx` opens an accessible native `<dialog>` checkout instructions modal (`showModal()`) that polls `GET /api/v1/wallet/topups/:topUpId` for settlement, opens `redirectUrl` when present (using `Telegram.WebApp.openLink` only inside Telegram), surfaces `Simulate Instant Payment (Sandbox)` (`POST /api/v1/wallet/topups/checkout/:topUpId/simulate-success`, disabled with `404` in production) in `import.meta.env.DEV`, and links directly to `POST /api/v1/wallet/topups/:topUpId/attach-receipt` so stalled or unconfirmed checkouts can convert to manual receipt review.

*Top-Up Submission (Client):*
1. Client sends money to Yekis Telebirr, CBE Bank, or Safaricom M-Pesa account.
2. In-app: selects provider, enters `amountEtb`, `transactionReference`, uploads receipt image or PDF.
3. `api.createTopUpRequest(formData)` → `POST /api/v1/wallet/topups` (multipart `FormData`, with offline-only `mockStore` fallback when the backend is unreachable).
4. Backend stores receipt in object store, creates `WalletTopUp { status: "PENDING" }`.
5. Notification sent to staff.

*Staff Review:*
1. Staff opens `TopUpQueue.tsx` → `GET /api/v1/wallet/topups/admin/queue`.
2. Staff views receipt image via presigned URL.
3. Clicks Approve → `POST /api/v1/wallet/topups/admin/:id/decision { decision: "APPROVED" }`.
4. Backend atomic transaction: `Wallet.balanceMinor += amountMinor`, `WalletTopUp.status = "APPROVED"`.
5. Audit event `TOPUP_APPROVED` written.

*Suspicious Top-Up Flagging:*
1. Staff can flag suspicious receipts → `POST /api/v1/wallet/topups/admin/:id/flag`.
2. Creates `TransactionFlag { type: "STAFF_FLAGGED" }` in the TMS system.
3. Top-up status set to `FLAGGED`, pending compliance review.

*Wallet Balance:*  
`GET /api/v1/escrow/wallet` returns `{ balanceMinor }` — displayed in ETB (divided by 100) on the wallet screen.

*Receipts (member-facing):*
1. Every money movement in the transaction list has a **Receipt** action (it used to read *Statement*, which did not tell anyone it was the document they were looking for). It opens the movement through `FiscalDocumentModal.tsx` and fetches `GET /api/v1/escrow/wallet/receipt?movementId=…` to print the receipt number, so the sheet quotes the same `YK-…` number the emailed copy carries.
2. The sheet's **Print / Save PDF** prints the receipt on the platform letterhead; the browser's own print dialog is what saves it, so no server-side PDF renderer sits in this path.
3. The same document arrives by email for each money event (see §3.9 *Money receipts*). Emails address the account's own address; an `@yekis.local` placeholder in development is skipped rather than bouncing.
4. A receipt link (`#/wallet?walletMovementId=…`, produced by `pushUrlFor(type, …)` in `notifications/push.service.ts`) opens that movement's receipt directly: `FullPlatformApp` reads the parameter off the hash route and hands it to `BrowserWallet` as `focusMovementId`. The open happens once after the movement list loads; a movement the account cannot see opens nothing, so the server's ownership check remains the authority.

**Files:** `BrowserWallet.tsx`, `TopUpQueue.tsx`, `components/FiscalDocumentModal.tsx`, `apps/backend/src/modules/topups/`, `apps/backend/src/modules/escrow/escrow.routes.ts`, `apps/backend/src/modules/finance/receiptNumber.ts`, `apps/backend/src/modules/finance/moneyMovements.ts`

---

### 9.8 Dispute Resolution

**What it does:** A four-stage escalation ladder for contested milestones. Freezes escrow until resolved. Supports negotiation, evidence submission, staff mediation, and formal arbitration.

**How it works:**

*Raising a Dispute:*
1. Either party clicks "Raise Dispute" → `POST /api/v1/disputes { contractId, milestoneId, category, description }`.
2. Backend validates the party is a contract signatory.
3. Atomic transaction: all funded milestones on the contract transition to `ESCROW_HELD → DISPUTED` (freeze), `Dispute { stage: "STAGE_1_NEGOTIATION" }` created.
4. 7-day direct negotiation window begins.

*Stage Progression:*

| Stage | Who Escalates | What Happens |
|---|---|---|
| `STAGE_1_NEGOTIATION` | Either party (after 7 days) | Moves to Stage 2; evidence window opens |
| `STAGE_2_EVIDENCE` | Either party | Each party can submit statements + file attachments |
| `STAGE_3_MEDIATION` | Either party | Staff compliance officer assigned, reviews evidence bundle |
| `STAGE_4_ARBITRATION` | Staff | Legal AACCSA arbitration initiated; external process |

*Resolution Outcomes:*
- `RELEASE_TO_FREELANCER`: 100% of escrowed milestone released to freelancer wallet (net fees).
- `REFUND_TO_CLIENT`: 100% of escrowed amount refunded to client wallet.
- `PARTIAL_SPLIT`: `freelancerShareMinor` to freelancer wallet; remainder to client wallet.

*Staff Dispute Queue:*  
`DisputeQueue.tsx` → `GET /api/v1/disputes/staff/queue` serves the mediation queue (Stage 3 by default) with server-side search, stage filter and paging, four KPI summary cards, an SLA-breach filter and per-row **Review**. Opening a case shows the disputed scope and deliverable, both parties' evidence statements and the mediation resolution form — the settlement preview is computed server-side by `POST /api/v1/admin/disputes/:id/split-preview` — beside the claim / add-evidence / escalate / send-to-arbitration workflow and a sticky **Confirm Final Resolution** / **Record Arbitration Award** decision bar, all behind the existing stage and permission gates.

**Files:** `DisputeQueue.tsx`, `EvidenceViewer.tsx`, `apps/backend/src/modules/disputes/`

---

### 9.9 Transaction Monitoring System (TMS / Compliance)

**What it does:** Automated AML heuristics that flag suspicious transaction patterns. All flags are non-blocking (except wallet mismatch which holds withdrawals). Staff investigate and file STRs with the FIC.

**How it works:**

*Automated Rules (triggered inline, non-blocking):*

```mermaid
flowchart LR
    Fund["Escrow Funding"] --> StructCheck["runStructuringCheck()\n≥3 payments just below\nETB 10,000 in 72h"]
    Release["Milestone Release"] --> VelCheck["runVelocityCheck()\n≥20 milestones\ncompleted in 48h"]
    Withdraw["Withdrawal Request"] --> PassCheck["runPassThroughCheck()\nWithdrawal ≥90% of\nrecent release in 24h"]
    Withdraw --> MismatchCheck["checkWalletMismatch()\nPayout phone ≠\nregistered phone"]

    StructCheck -->|Flag created| TmsDB[("TransactionFlag\nPENDING_REVIEW")]
    VelCheck -->|Flag created| TmsDB
    PassCheck -->|Flag created| TmsDB
    MismatchCheck -->|BLOCKS + Flag| TmsDB
```

*Wallet Mismatch (Blocking):*
- Only AML rule that actively blocks a user action.
- Returns `HTTP 202 { error: "HELD_FOR_REVIEW" }` instead of processing the withdrawal.
- Creates `TransactionFlag { type: "WALLET_MISMATCH" }`.

*Risk & Fraud workspace:*
1. `Risk.tsx` → `GET /api/v1/tms/queue` via `opsListApi.riskFlags`; the four KPI cards read the queue-wide `stats` block and filter by awaiting review, critical `WALLET_MISMATCH`, overdue STR or filed STR. Search, rule type, status and paging stay server-side; a deep-linked flag not on the current page loads through `flagId`.
2. Staff reviews the flag's masked `details` payload, user context, activity timeline and existing support thread beside the evidence.
3. Options:
   - **File STR** → `POST /api/v1/tms/:flagId/file-str { strReferenceNumber, reviewNotes, suspendAccount }` — records the regulatory filing with FIC.
   - **Dismiss** → `POST /api/v1/tms/:flagId/dismiss { reviewNotes }` — closes the flag after investigation.
   - **Lift hold** → `POST /api/v1/tms/users/:userId/lift-hold { reason }`.
   - **Credit client** (late provider top-up) and **Dismiss without credit** use the linked top-up's wallet route so the flag and wallet agree.

**Files:** `apps/frontend/src/pages/ops/pages/Risk.tsx`, `components/CaseMessagePanel.tsx`, `apps/backend/src/modules/tms/`

---

### 9.10 Notifications

**What it does:** Multi-channel notification delivery for platform events. Dispatches in-app records, socket frames, browser Web Push, Telegram bot messages, and SMS for financial/legal events.

**How it works:**

1. Domain modules (Escrow, Disputes, KYC, Top-Up, Proposals, Jobs) call `notificationQueue.add("event-type", { userId, message, …metadata })`.
2. `notification.worker.ts` processes the BullMQ job:
   - Always creates the `Notification` DB record (for the in-app bell) **first**.
   - Emits `notify:<event-type>` on `user:<userId>` with the notification id and flattened metadata.
   - For **critical event types** (`escrow-funded`, `escrow-released`, `dispute-raised`, `dispute-resolved`, `kyc-rejected`, `withdrawal-held`): calls `sms.client.ts` (whichever SMS provider `getSmsConfig()` resolves — SMSEthiopia or a free Android-phone gateway, see §3.9) and `telegram.client.ts` (bot message).
   - Calls `push.service.ts` to send a Web Push to every `PushSubscription`; `pushSentAt` is stamped only when at least one device accepted it.
3. `pushReminders.worker.ts` runs every ten minutes. It no-ops without VAPID, considers only accounts that still have a `PushSubscription`, and groups each user's unread, already-pushed rows older than the cooldown into **one** digest, stopping after `PUSH_REMINDER_MAX_COUNT` (default 2; `0` disables).
4. Email is sent per event **except** for `EMAIL_EXEMPT_NOTIFICATION_TYPES` (`new-message`). Chat is covered by `chatReminder.worker.ts` instead: every five minutes it collects the conversations a member has left unanswered past `CHAT_EMAIL_REMINDER_AFTER_MINUTES` (default 30) and sends one batched reminder, capped by `CHAT_EMAIL_REMINDER_MAX_COUNT` (default 1; `0` disables chat email) and `CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES` (default 180). The worker creates no `Notification` row — see §3.10 for the full rule.
5. The member reads notifications in `NotificationCenter.tsx` (`GET /api/v1/notifications`), enables device alerts through `PushNotificationToggle` (`GET /push/config`, `POST /push/subscribe`, `POST /push/test`), and marks read with `POST /notifications/:id/read` or `/read-all`.

**Files:** `NotificationCenter.tsx`, `components/PushNotificationToggle.tsx`, `lib/pushNotifications.ts`, `public/sw.js`, `apps/backend/src/modules/notifications/`, `apps/backend/src/modules/chat/chatReminder.service.ts`, `apps/backend/src/queue/notification.worker.ts`, `apps/backend/src/queue/pushReminders.worker.ts`, `apps/backend/src/queue/chatReminder.worker.ts`

---

### 9.11 Support Chat

**What it does:** In-app customer support ticketing system. Users open support conversations which are load-balanced to available staff agents.

**How it works:**

1. User clicks "Chat" → `SupportChat.tsx` → `POST /api/v1/chat/conversations { subject }`.
2. Backend creates `Conversation { status: "OPEN" }`, auto-assigns to a staff agent (load-balancing by least-open-conversations).
3. Messages sent via `POST /api/v1/chat/conversations/:id/messages { body }`.
4. All messages pass through `circumvention.middleware.ts` (same anti-circumvention filter as direct job messaging).
5. Staff views all open tickets via `GET /api/v1/chat/admin/conversations`.
6. Staff can close ticket → `PATCH /api/v1/chat/admin/conversations/:id/status { status: "CLOSED" }`.
7. Unauthenticated users (pre-login) can open guest conversations via `POST /api/v1/chat/guest/conversations`.
8. Email: none per message. A conversation left unanswered for `CHAT_EMAIL_REMINDER_AFTER_MINUTES` (default 30) produces one reminder email per member per scan, listing what is waiting (§3.10).

**Files:** `SupportChat.tsx`, `apps/backend/src/modules/chat/`, `apps/backend/src/queue/chatReminder.worker.ts`

---

### 9.12 Profiles, Skills & Reviews

**What it does:** User discovery, reputation, and portfolio showcase. Freelancers build profiles; clients and freelancers leave double-blind mutual reviews after contract completion.

**How it works:**

*Profile:*
- `ProfilePage.tsx` renders the public profile directly on the workspace background board (`--color-bg`). When the member has published a Profile Studio design (`profileStudio.isDefault === false` and `canViewFullProfile`), the page renders the shared data-driven `ProfileRenderer` with the published snapshot, platform identity/trust facts (identity, verification, availability, reputation stats, reviews and report/message actions) pinned outside the member-controlled layout. Otherwise it keeps the fixed fallback composition (`pv-masthead` with `YekisAvatar`, `<h1>` display name, verification tier text, primary skill, bold text-only availability status per `RULE.md` §2, and `.pv-actions` — `Edit Profile` when `isOwnProfile && onOpenProfileStudio`, or `Message` + `Report Profile` for visitors — above the 4-cell `.pv-kpi-strip` ledger and two-column `.pv-board` with `.pv-rail` skills/metadata and `.pv-canvas` bio, borderless portfolio gallery, reviews, or restricted notice when `!profile.canViewFullProfile`). Profile reports open in a native `<dialog>` (`showModal()`, `closedby="any"` + pointer-bounds light-dismiss fallback) and submit `reportProfileSchema` enum codes (`FAKE_IDENTITY`, `MISLEADING_SKILLS`, `OFF_PLATFORM_CONTACT`, `OFFENSIVE_CONTENT`, `SPAM`, `OTHER`) to `POST /api/v1/users/:userId/report`. The legacy localStorage portfolio fallback was removed from the public view; the server is the only source of truth.
- `ProfileStudioPage.tsx` (`#/app/profile/studio`) wraps the `ProfileStudio` builder: templates, accents, density/typography, cover presets or uploaded custom cover, ordered/toggleable sections (reviews always visible), and up to 20 portfolio projects with cover/gallery uploads. Drafts autosave after a pause with optimistic `baseRevision` checks and a visible retry/conflict state; explicit **Publish** freezes an immutable revision, and **History** loads/restores up to 20 snapshots. UI copy is localized in all four languages (`studioCopy.ts`), dialogs are native `<dialog>` modals with focus/interaction semantics, and theme changes only colours/backgrounds/borders/shadows/opacity.
- Visibility controlled by `User.profileVisibility` (`PUBLIC`, `PROPOSERS`, `PRIVATE`).
- `ProfileEditPage.tsx` → `PATCH /api/v1/users/me/profile` + `/api/v1/portfolio/me*` — renders directly on the workspace background board (two-column sticky identity/readiness rail on the left, full-width hairline-separated editorial sections on the right) and updates name, bio, primary/additional skills (auto-syncing `primarySkillId` into `skillIds`), portfolio items (synced to `POST`/`PATCH`/`DELETE /api/v1/portfolio/me` alongside local draft storage), availability, and `profileVisibility`. A chosen photo is compressed to a 320px JPEG in `apps/frontend/src/lib/avatarImage.ts` and uploaded to `POST /api/v1/users/me/avatar`; the returned `/api/v1/users/avatars/<id>` URL is what the PATCH stores in `avatarUrl`. The photo is applied immediately, while the rest of the form waits for **Save Changes**.
- `GET /api/v1/users/avatars/:avatarId` serves the stored image publicly with `Cache-Control: immutable`. A replacement upload creates a new id and deletes the old row, so a cached URL can never show somebody else's newer photo; clearing the avatar (`avatarUrl: null`) deletes the bytes.
- `ProfileView` records are written each time a profile is viewed (analytics).

*Skills Taxonomy:*
- Skills are pre-seeded into the `Skill` table (Amharic + English names, categorized).
- `GET /api/v1/skills` returns the full taxonomy for selection UI.

*Double-Blind Reviews:*
1. A member of a contract whose money has moved (at least one `RELEASED` milestone) submits `POST /api/v1/reviews/contracts/:id/review { rating, comment }`. A contract carries **one review per party** (`@@unique([contractId, authorId])`): the client reviews the freelancer and the freelancer reviews the client, and a second submission by the same author is refused.
2. The review is created with `isBlind: true` — hidden from the other party.
3. Reveal triggers, applied to the **pair** (revealing one side alone would read as a one-sided conversation):
   - **Both parties submit**: `isBlind → false` for both rows immediately (`review.service.ts`), recalculating `ratingAverage`, `ratingCount`, and `ratingBayesianScore` for both parties and invalidating `featured:carousel`.
   - **14-day timeout**: `reviewReveal.worker.ts` (`reviewReveal.handler.ts`) takes every blind review older than 14 days, reveals that contract's reviews (plus any legacy blind `GigReview`s), and recalculates ratings for all targets via `recalculateUserRating()`.
4. On reveal, Bayesian rating recalculated in `review.service.ts`: $R_{\text{bayesian}} = \frac{v}{v + 3} R + \frac{3}{v + 3} \cdot 3.0$ (with raw mean stored in `User.ratingAverage` and Bayesian score in `User.ratingBayesianScore`).
5. `User.ratingBayesianScore`, `User.ratingAverage`, and `User.ratingCount` are updated and `featured:carousel` is invalidated.
6. `GET /api/v1/contracts` projects the rule per viewer — `reviewEligible`, `myReview`, `counterpartyReview` (only once revealed) and `counterpartyReviewPending` — so the blind is enforced by the API, and `ContractReviewPanel` in the contract card only renders those fields.

*Featured Talent Carousel:*
- `FeaturedCarousel.tsx` → `GET /api/v1/featured` returns a curated list of freelancers (including recent revealed reviews). Opening the Quick-View `<dialog>` modal (`showModal()`, `closedby="any"` + pointer fallback) also fetches live `GET /api/v1/users/:userId/profile` and `GET /api/v1/reviews/users/:userId/reviews` data so newly revealed ratings and completed jobs appear immediately.
- `featuredRefresh.worker.ts` periodically recalculates the featured pool using algorithm:
  - Top-rated (Bayesian score)
  - Recently verified (new to the platform — cold-start boost)
  - Staff-pinned (manually curated by admin)
  - Category balancing (ensures diversity across skill categories)

*Profile Reports:*
- Users can report profiles via `POST /api/v1/profiles/:id/report { reason, details }`.
- `ReportsQueue.tsx` (Operations Console, `/staff/reports`) is the moderation queue and case workspace for `GET /api/v1/staff/reports` (deep link via `reportId`, fetched by `opsApi.profileReport(id)` when the report is not on the current page). The queue shows four clickable KPI cards fed by the server's queue-wide `stats`: **Awaiting moderation** (`awaitingModeration`), **Critical / High** (`criticalHigh`), **Repeat offenders** (`repeatOffenders`) and **Escrow at risk** (`escrowAtRisk`, formatted in minor-unit ETB), each with `Since last week` and the 7-day change; clicking a card applies its preset (`OPEN`, `severity=CRITICAL,HIGH`, `repeat=true`, `escrow=true`) and clicking the active card clears it. The toolbar searches name, email, UCID or excerpt and filters by violation type (`ReportReason`) and status (`OPEN`, `UNDER_REVIEW`, `RESOLVED_*`); the table lists `Reported user`, `Violation`, `Severity`, `Reported`, `Escrow` and a per-row **Review** action, with `Pager` pagination and a permission-gated (`featured.manage`) **Refresh Featured Carousel** action. Opening a report shows the breadcrumb `Profile Reports / <violation>`, the reported display name with severity and status text labels, and the escrow total with `Active escrow` / `No active escrow`; the left column holds the tinted **Why this was reported** card (quoted statement/excerpt, report tag, details and source) and **Reported account** (Email, Role, KYC tier/status, History of reports and warnings, and an **Inspect** link into Users); the right column holds **Submitted evidence** (opens the evidence viewer), the blue-tinted **Reporter** card (name, role/email, reported-on date) and **Moderation history** (resolved report decisions with reviewer and date). A sticky **Decision** bar offers a **Note template** select (enforcement presets or a custom note), **Dismiss**, **Hide profile** and **Ban & suspend** buttons with confirmation modals, and the case hotkeys `↑↓` navigate the loaded rows, `W`/`H` request hide, `B` ban, `D` dismiss and `R` focuses the note template.
- All `.report-*` styles live in the inline-size container `report-page` at the end of `ops-console.css` (breakpoints 920/900/720/520/360/300px), use `--tone-*` colour mixes for KPI bands and tinted reporter/reason surfaces, keep severity/statuses as bold text with no pill backgrounds, and change only colours between themes. The desktop decision bar reserves right padding for the floating Ask Yekis launcher and the queue leaves bottom scroll margin for the pager; below 720px the decision bar becomes static, the case grid and rows stack, and the KPI grid collapses 4 → 2 → 1 columns. `tests/ops-profile-reports-console.test.ts` guards that every rendered `report-*` class has a rule and pins the KPI/card/container/launcher rules and the queue/detail wiring; the offline mock in `mockData.ts` mirrors the filters, `reportId` and `stats`.

**Files:** `ProfilePage.tsx`, `ProfileEditPage.tsx`, `profile/ProfileStudio.tsx`, `profile/ProfileStudio.css`, `profile/ProfileStudioPage.tsx`, `profile/studioTypes.ts`, `profile/studioCopy.ts`, `profile/studioExport.ts`, `FeaturedCarousel.tsx`, `apps/backend/src/modules/profiles/` (`studio.service.ts`, `studio.routes.ts`, `studio-moderation.service.ts`), `reviews/`, `skills/`, `featured/`, `portfolio/`

---

### 9.13 Telegram Bot

**What it does:** Official Yekis bot (`@YekisBot`) implemented with Grammy framework. Provides bot-native job browsing, wallet checks, and KYC guidance via interactive conversational wizards.

**How it works:**

1. Bot connects to Telegram Bot API via webhook or long-polling (configured by `BOT_WEBHOOK_URL` env var).
2. Grammy router handles commands: `/start`, `/wallet`, `/jobs`, `/kyc`, `/help`.
3. **Deep linking:** `/start ref_<jobId>` opens the bot directly to a specific job detail.
4. **Account linking:** If a Telegram user has an existing platform account with the same `telegramUserId`, the bot authenticates them automatically.
5. **Interactive scenes** (Grammy conversations): multi-step wizards for browsing jobs, submitting proposals, and checking KYC status — all driven by inline keyboard buttons.
6. **Notification delivery:** `notification.worker.ts` calls `telegram.client.ts` to push messages to `User.telegramChatId` for critical financial events.

**Files:** `apps/backend/src/modules/bot/`, `apps/backend/src/modules/notifications/telegram.client.ts`

---

### 9.14 Background Workers

All asynchronous processing runs via **BullMQ** queues backed by **Redis**. Workers are started in `server.ts` as side-effect imports and run in the same Node.js process as the API (recommended to split into separate process/container in production).

| Worker | File | What It Does |
|---|---|---|
| `autoRelease.handler.ts` / `autoRelease.worker.ts` | `queue/` | Listens on the `auto-release` queue. Fires a client warning notification 24 h before the deadline; auto-releases escrowed funds at day 7 if the client has not acted. Stale-checks the milestone state first, and skips the release while the contract is still inside its 7-day cooling-off window. |
| `gigAutoRelease.handler.ts` / `gigAutoRelease.worker.ts` | `queue/` | The same pattern for gig orders, keyed on `gigOrderId`. |
| `kycRefresh.worker.ts` | `queue/` | Runs daily at 03:00 UTC (cron). Sweeps all `VERIFIED` KYC records where `nextReviewDueAt <= now()`, marks them `periodicReviewPending = true` and notifies the user that re-verification is due. |
| `notification.worker.ts` | `queue/` | Processes notification events from all domain modules. Persists the in-app `Notification` record **first**, then pushes over the socket, then fans out to Telegram and the configured SMS provider (§3.9) for critical event types. |
| `reviewReveal.handler.ts` / `reviewReveal.worker.ts` | `queue/` | Recurring sweep. Sets `isBlind = false` on contract reviews (and legacy blind gig reviews) older than 14 days. Recalculates `ratingAverage`, `ratingCount`, and `ratingBayesianScore` via `recalculateUserRating()` (plus `recalculateGigRating()`), and invalidates `featured:carousel`. |
| `featuredRefresh.worker.ts` | `queue/` | Recurring sweep. Recalculates featured freelancer carousel rankings using Bayesian score, verification recency, staff pins, and category balance algorithm. |
| `paymentReconcile.worker.ts` | `queue/` | Runs every 10 minutes. Polls the provider's status API for transactions stuck in `PENDING` and replays them through the same idempotent webhook handler. |
| `tmsScan.worker.ts` | `queue/` | Runs every 15 minutes. Executes the AML rule engine and sweeps STR filing SLAs, alerting staff when one is breached. |
| `withholdingRemittance.worker.ts` | `queue/` | Runs at 23:00 UTC on the 1st of each month. Computes the prior month's ERA withholding from `PlatformFeeCredit`. **It does not file anything** — a human submits it and records the ERA reference. |
| `auditPurge.worker.ts` | `queue/` | Runs daily at 05:00 UTC. Deletes audit rows past their retention stamp **and** past the hard ten-year floor, in bounded batches, and audits the purge itself. |

---

### 9.15 Gig Marketplace

**What it does:** A second route to market, shaped like a services catalogue rather than a job board. A freelancer publishes a gig with up to three priced packages; a client orders one, funds it into escrow, receives a deliverable, may request revisions within the gig's cap, and accepts.

**The flow, end to end:**

1. **Publish** — the freelancer creates a gig (`DRAFT`) with 1–3 packages. Only `FREELANCER` and `BOTH` roles may. The gig is indexed into OpenSearch. It sits in the review queue — it is not in the marketplace yet.
2. **Moderate** — a staff member with `gigs.moderate` publishes or rejects it. **Publication is a staff decision**: search hard-codes `status: "ACTIVE"`, and a non-`ACTIVE` gig is a 404 for anyone but its owner and staff. The decision is recorded on the gig (`moderationNote`, `moderatedAt`) and the seller is notified (`gig-approved` / `gig-rejected`) — so "we will notify you once a decision is made" is a promise the platform keeps. A rejected gig shows the staff reason on the seller's own gig card, and editing it puts it back into the review queue.
3. **Order** — a client picks a package. The gig must be `ACTIVE`, and the client cannot order their own gig.
4. **Fund** — the client's wallet is debited into escrow. The debit uses a conditional update with a `gte` guard, so the database arbitrates a concurrent double-funding.
5. **Deliver** — the freelancer submits; a 7-day auto-release timer starts.
6. **Revise** — the client may request a revision, which cancels the auto-release timer and increments `revisionsUsed` against the gig's `maxRevisions`.
7. **Accept** — the client's acceptance releases the escrow to the freelancer net, or the timer fires and it happens anyway.

**Files:** `GigMarketplace.tsx` (buyer), `GigSellerDashboard.tsx` (seller), `pages/ops/pages/GigModeration.tsx` (staff).

**What is different from the milestone flow**, and why it matters: a gig order reuses the escrow module's **fee engine** but **reimplements the escrow handling inline**. It does not call `placeEscrowHold()`, it does not call `releaseMilestoneFunds()`, it has no admin escrow hold, and — the significant one — **it posts no double-entry journal at all**. A gig order moves money and the ledger does not see it.

---

### 9.16 Operations Console

**What it does:** The staff workspace. Twenty-three pages, all reached from one shell that replaces the marketplace for anyone with a staff role. See [docs/ADMIN_STAFF_SIDEBAR_FEATURES_REFERENCE.md](./ADMIN_STAFF_SIDEBAR_FEATURES_REFERENCE.md) for all 23 sidebar pages by Admin/Employee role and [docs/ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md](./ADMIN_STAFF_DASHBOARD_CONTENTS_REFERENCE.md) for the Overview Command Center specification.

**The shape of an operator's day** is the **Action Center** on the Overview page: a prioritised list built from live data — breached dispute SLAs first, then open critical risk flags, failed health checks, reconciliation mismatches, pending payouts, KYC awaiting review, and open profile reports.

**The six nav groups** map to the six things staff do: watch the whole platform (Overview); work cases (Support Desk, Dispute Mediation, Risk & Fraud); clear review queues (KYC, Profile Reports, Gig Moderation, Receipts); handle money (Contracts, Payments, Payouts, Escrow, Reconciliation, Tax Reports, Ledger, Reports); administer it (Users, Staff & Roles, Featured Talent, Telegram Bot, Audit Logs, System Health); and manage themselves (My Profile).

**Three things a staff member can do that carry money or law:**
- **Release escrow** (`escrow.release`, step-up auth) — forces a milestone out of review or dispute into `RELEASED`, with the platform earnings and the ledger journals posted in the same transaction.
- **Settle a payout** (`payouts.settle`, step-up auth) — records the provider's outcome. `CONFIRMED` posts the disbursement journal in the same transaction; `FAILED` re-credits the wallet in the same transaction.
- **Open a breach incident** (`incidents.manage`, step-up auth) — starts the PDPP response chain: session revocation, staff and user notification, the 72-hour ECA clock, and the prepared filing.

**What the console does not do:** it does not gate its own action buttons by permission. Every action is enforced by the backend's `requirePermission`, and the console hides only the navigation to it.

---

### 9.17 Multilingual & Localization Workflow

**What it does:** Serves the platform in four Ethiopian working languages — English (default), አማርኛ, Afaan Oromoo and ትግርኛ — in both the browser platform and the Telegram bot.

**How the language is chosen:** the browser reads `localStorage["yekis-language"]`, then `navigator.language`, then English. The choice is written back to `User.languagePreference` and re-applied on login, so the language follows the user between devices. The bot offers a language keyboard, stores the choice on the session *and* on the user, and renders push notifications in the user's own language.

**Two catalogues, not one.** The frontend holds 598 leaf keys in `i18n.ts`; the bot holds 243 flat keys in `modules/bot/locales/*.json`. The bot's keys are a different namespace from the frontend's.

**Where it falls short today:**
- Roughly **1,974 hardcoded JSX text literals** remain across the frontend — **1,296** of them in the 106 files that never import the i18n module, concentrated in the ops console, which is English-only by design. There is no lint rule and no parity test preventing more. `node scripts/measure-frontend-i18n.mjs` prints the current figure.
- **Registration accepts all four platform languages.** `RegisterInput.languagePreference` is `z.enum(["am", "en", "om", "ti"])`, accepting `en`, `am`, `om`, and `ti` without validation failure.
- **The bot's language collapses to am/en** after every inbound message, so a bot user who selects `om` or `ti` is silently switched back to English.
- **No RTL support** — the platform is left-to-right only, and `dir` is never set.

---

### 9.18 Telebirr B2C Automated Disbursement & Ledger Rollback

**What it does:** Moves a freelancer's earned balance out to their phone number, and guarantees that the books and the money agree.

**The call.** `POST /api/v1/escrow/wallet/withdraw` requires, in order: a verified account (Tier 1 under the MVP policy), a fresh session (`requireFreshAuth(300)`), a verified phone, no active contract or open dispute for the paying party, a matching payout destination, and **an SMS approval code for this specific payout**. The code is verified inside the service immediately before the wallet is debited, and consumed when the payout completes — one code, one payout.

**The debit and the provider call.** The wallet debit, the audit event and the `PayoutTransaction` row are **one transaction**. The provider call is deliberately **outside** it: Telebirr is an external system that cannot join a database transaction, and calling it inside would hold a pooled connection open across a network round trip. What goes wrong if the process dies in between is bounded and recoverable: a `PROCESSING` payout with a provider reference exists, which is exactly the state the reconciliation sweep and staff settlement exist for.

**The three outcomes:**
- **Confirmed** — the payout is marked `CONFIRMED` and the disbursement journal is posted **in the same transaction**. Either both happen or the payout stays `PROCESSING`. The journal debits the user's liability account for the gross and credits the Telebirr settlement asset for the net.
- **Refused** — the wallet is re-credited and the payout marked `FAILED`, with the reason recorded. Nothing is left behind.
- **Pending** — the payout stays `PROCESSING` with the provider reference, awaiting the webhook or the reconciliation sweep.

**The rollback that matters.** An earlier version marked the payout `CONFIRMED` first and posted the journal afterwards, in a separate transaction with no error handling. A journal failure then propagated with the payout already `CONFIRMED` and the money already gone: the route 500'd, the user retried, and a **second** disbursement went out while the first had landed. Now either both happen or neither does — and no `CONFIRMED` payout exists without its journal.

**The fee.** The provider's cash-out fee is collected once, on the transaction gross, at **release** time — not at cash-out. The platform's overall take is therefore a single 7.5% (7% commission + 0.5% provider fee) rather than 7% here and a surprise deduction at cash-out.

**Still open:** CBE Birr B2C is not implemented (the CBE client throws), so the CBE settlement asset account exists but is never credited by a disbursement.

---
