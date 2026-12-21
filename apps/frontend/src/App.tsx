// === IMPORTS ===
import { useState, useEffect, useCallback, useRef } from "react";
import { useTelegramMiniApp } from "./telegram/useTelegramMiniApp";
import { getTelegramWebApp, isTelegramMiniApp, reloadTelegramMiniApp } from "./telegram/webApp";
import { initAnalytics, events } from "./analytics";
import { CookieBanner } from "./CookieBanner";
import {
  api,
  type TelegramAuthResponse,
  type TopUpRequest,
  type Milestone,
  type Job,
  type MeResponse,
} from "./api/client";
import { FullPlatformApp } from "./FullPlatformApp";
import { YekisAvatar } from "./components/YekisAvatar";
import {
  Home,
  Search,
  Briefcase,
  Wallet,
  UserCircle,
  ArrowLeft,
  PlusCircle,
  User,
  Briefcase as BriefcaseIcon,
  Sun,
  Moon,
  LogOut,
  CheckCircle2,
  ShieldAlert,
  RefreshCw,
  X,
  Eye,
  EyeOff,
  Copy,
} from "lucide-react";
import { PaymentReturn } from "./PaymentReturn";
import { OnboardingVerification } from "./OnboardingVerification";
import { useTheme } from "./theme/ThemeContext";
import { useI18n, isLanguage } from "./i18n";
import { FileUploader } from "@/components/ui/file-upload-1";
import "./telegram/miniApp.css";

// === INTERFACES & TYPES ===
type Role = "CLIENT" | "FREELANCER" | "ADMIN";
type Tab = "home" | "jobs" | "escrow" | "wallet" | "kyc" | "disputes";
type KycStatus = "NOT_SUBMITTED" | "UNDER_REVIEW" | "APPROVED";

const getDefaultMilestoneDueDate = (): string =>
  new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0];

const paymentAccounts = {
  TELEBIRR: {
    label: "Telebirr",
    accountName: "Yekis Jobs",
    accountNumber: "0910 011 818",
    image: "/payment/Telebirr.png",
    imgStyle: {
      width: "70px",
      height: "70px",
      objectFit: "contain",
      borderRadius: "8px",
      flexShrink: 0,
    } as React.CSSProperties,
  },
  CBE_BIRR: {
    label: "CBE Bank",
    accountName: "Yekis Jobs",
    accountNumber: "1000300802428",
    image: "/payment/cbe payment.jpg",
    imgStyle: {
      width: "70px",
      height: "70px",
      objectFit: "cover",
      borderRadius: "8px",
      flexShrink: 0,
    } as React.CSSProperties,
  },
  M_PESA: {
    label: "Safaricom M-Pesa",
    accountName: "Yekis Jobs",
    accountNumber: "0716 356 515 (Till: 882199)",
    image: "/payment/mpesa.svg",
    imgStyle: {
      width: "70px",
      height: "70px",
      objectFit: "contain",
      borderRadius: "8px",
      flexShrink: 0,
    } as React.CSSProperties,
  },
};

const roleOptions: {
  role: Role;
  title: string;
  description: string;
  icon: React.ReactNode;
}[] = [
  {
    role: "FREELANCER",
    title: "I want to work",
    description:
      "Browse Ethiopian gigs, submit bids, and receive escrow-guaranteed payouts.",
    icon: <User size={24} />,
  },
  {
    role: "CLIENT",
    title: "I need work done",
    description:
      "Post a job, hire verified talent, and protect payments with milestone escrow.",
    icon: <BriefcaseIcon size={24} />,
  },
];

function formatRole(role: Role) {
  return role === "FREELANCER"
    ? "Freelancer"
    : role === "ADMIN"
      ? "Team workspace"
      : "Client";
}

/**
 * The server's vocabulary for a Telegram credential it could not verify
 * (`apps/backend/src/modules/auth/telegram.service.ts`). These are codes, not
 * sentences: a person cannot act on "BAD_SIGNATURE", so the Mini App maps
 * them to something they can.
 */
const TELEGRAM_VERIFY_CODES = [
  "BAD_SIGNATURE",
  "STALE_AUTH_DATE",
  "INVALID_AUTH_DATE",
  "NO_AUTH_DATE",
  "NO_USER",
] as const;

function normalizeEthiopianPhone(input: string): string {
  const trimmed = input.trim();
  if (trimmed.includes("@")) return trimmed.toLowerCase();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("251") && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.startsWith("0") && digits.length === 10) {
    return `+251${digits.slice(1)}`;
  }
  if (digits.startsWith("9") && digits.length === 9) {
    return `+251${digits}`;
  }
  if (trimmed.startsWith("+")) {
    return trimmed;
  }
  return digits ? `+251${digits}` : trimmed;
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const { language, setLanguage } = useI18n();
  const telegram = useTelegramMiniApp();

  const [telegramSession, setTelegramSession] =
    useState<TelegramAuthResponse | null>(null);
  const [userProfile, setUserProfile] = useState<MeResponse | null>(null);
  const [telegramAuthStatus, setTelegramAuthStatus] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [telegramAuthError, setTelegramAuthError] = useState("");

  /**
   * True when the host cannot verify a Telegram credential.
   *
   * Two different things cause it — the server has no bot token, or the
   * server said so — and the person in front of the Mini App cannot tell
   * them apart. It does not matter: either way the answer is the same.
   * Telegram sign-in is unavailable, so the phone and password path is
   * offered and the reason is stated in words the person can act on.
   *
   * It used to be shown as a developer instruction ("add your bot token to
   * apps/backend/.env"), which is both unreadable and untrue as a
   * description of what happened: the Mini App had not failed to find a
   * token, it had been handed a successful sign-in that was never real.
   */
  const [telegramUnavailable, setTelegramUnavailable] = useState(false);

  /**
   * The address being proven for an email sign-up, or null.
   *
   * An address has to be proven before the account exists — it is the login
   * identifier and the destination of every transactional mail, so an
   * unproven one is somebody else's inbox. The web signup proves it with the
   * same six-digit code, and the Mini App now does the same for an address
   * that is used to create an account.
   */
  const [miniSignupEmail, setMiniSignupEmail] = useState<string | null>(null);

  // Mobile Auth states
  const [showMobileLogin, setShowMobileLogin] = useState(false);
  const [mobileAuthMode, setMobileAuthMode] = useState<"signin" | "signup">(
    "signin",
  );
  const [mobilePhone, setMobilePhone] = useState("");
  const [mobilePassword, setMobilePassword] = useState("");
  const [showMobilePassword, setShowMobilePassword] = useState(false);
  const [mobileRole, setMobileRole] = useState<"CLIENT" | "FREELANCER" | "BOTH">(
    "FREELANCER",
  );

  const [role, setRole] = useState<Role>(() => {
    const savedRole = window.localStorage.getItem("yekis-role");
    return savedRole === "FREELANCER" || savedRole === "ADMIN"
      ? savedRole
      : "CLIENT";
  });
  const [activeTab, setActiveTab] = useState<Tab>("home");
  const [walletBalance, setWalletBalance] = useState(0);
  const [kycStatus, setKycStatus] = useState<KycStatus>("NOT_SUBMITTED");
  const [kycFullName, setKycFullName] = useState("");
  const [kycDateOfBirth, setKycDateOfBirth] = useState("");
  const [faydaIdNumber, setFaydaIdNumber] = useState("");
  const [faydaIdPhoto, setFaydaIdPhoto] = useState<File | null>(null);
  const [selfieWithIdPhoto, setSelfieWithIdPhoto] = useState<File | null>(null);
  const [kycError, setKycError] = useState("");
  const [kycSuccess, setKycSuccess] = useState("");
  const kycNamePrefilledRef = useRef(false);

  useEffect(() => {
    if (kycNamePrefilledRef.current || !userProfile) return;
    const derived =
      [userProfile.firstName, userProfile.lastName].filter(Boolean).join(" ").trim() ||
      userProfile.displayName?.trim() ||
      "";
    if (derived) {
      kycNamePrefilledRef.current = true;
      setKycFullName((prev) => prev || derived);
    }
  }, [userProfile]);
  const [topUpMethod, setTopUpMethod] = useState<"INSTANT" | "MANUAL">("MANUAL");
  const [topUpAmount, setTopUpAmount] = useState("");
  const [topUpRail, setTopUpRail] = useState<"TELEBIRR" | "CBE_BIRR" | "M_PESA">("CBE_BIRR");
  const [checkoutRail, setCheckoutRail] = useState<"TELEBIRR" | "CBE_BIRR" | "M_PESA">("TELEBIRR");
  const [checkoutFallback, setCheckoutFallback] = useState<{
    amount: string;
    provider: "TELEBIRR" | "CBE_BIRR" | "M_PESA";
    reason: string;
  } | null>(null);
  const [attachingReceiptTopUpId, setAttachingReceiptTopUpId] = useState<string | null>(null);
  const [attachRefNumber, setAttachRefNumber] = useState("");
  const [attachReceiptFile, setAttachReceiptFile] = useState<File | null>(null);
  const [topUpReference, setTopUpReference] = useState("");
  const [topUpReceipt, setTopUpReceipt] = useState<File | null>(null);
  const [topUpRequests, setTopUpRequests] = useState<TopUpRequest[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showJobForm, setShowJobForm] = useState(false);
  const [jobForm, setJobForm] = useState({
    title: "",
    category: "WEB_APP_DEVELOPMENT",
    description: "",
    budgetMin: "",
    budgetMax: "",
    deadline: getDefaultMilestoneDueDate(),
  });

  const [jobDetail, setJobDetail] = useState<{ isOpen: boolean; job: Job | null }>({
    isOpen: false,
    job: null,
  });

  // Proposal modal state
  const [proposalModal, setProposalModal] = useState<{
    isOpen: boolean;
    jobId: string;
    jobTitle: string;
    amountEtb: string;
    days: string;
    coverLetter: string;
    attachments: File[];
  }>({
    isOpen: false,
    jobId: "",
    jobTitle: "",
    amountEtb: "",
    days: "7",
    coverLetter: "",
    attachments: [],
  });

  const [telebirrModal, setTelebirrModal] = useState<{
    isOpen: boolean;
    redirectUrl: string | null;
    topUpId: string | null;
    amount: number;
    provider: "TELEBIRR" | "CBE_BIRR" | "M_PESA";
    isSimulating: boolean;
  }>({
    isOpen: false,
    redirectUrl: null,
    topUpId: null,
    amount: 0,
    provider: "TELEBIRR",
    isSimulating: false,
  });

  const fetchWallet = async () => {
    try {
      setWalletBalance((await api.getWallet()).balanceMinor / 100);
    } catch {
      /* session may be demo */
    }
  };
  const fetchKycStatus = async () => {
    try {
      const status = await api.getKycStatus();
      setKycStatus(
        status.status === "VERIFIED"
          ? "APPROVED"
          : status.status === "UNDER_REVIEW"
            ? "UNDER_REVIEW"
            : "NOT_SUBMITTED",
      );
    } catch {
      /* session may be demo */
    }
  };
  const fetchTopUpRequests = async () => {
    try {
      const data = await api.getTopUpRequests();
      setTopUpRequests(Array.isArray(data) ? data : []);
    } catch {
      setTopUpRequests([]);
    }
  };
  const fetchMilestones = async () => {
    try {
      const data = await api.getMilestones();
      setMilestones(Array.isArray(data) ? data : []);
    } catch {
      setMilestones([]);
    }
  };
  const fetchJobs = async () => {
    try {
      const data = await api.getJobs({ status: "OPEN" });
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
    } catch {
      setJobs([]);
    }
  };

  const loadData = useCallback(async () => {
    try {
      const me = await api.getMe();
      setUserProfile(me);
      if (
        me.role === "ADMIN" ||
        me.role === "FREELANCER" ||
        me.role === "CLIENT"
      ) {
        setRole(me.role as Role);
        window.localStorage.setItem("yekis-role", me.role);
      }
    } catch {
      // ignore
    }
    await Promise.allSettled([
      fetchWallet(),
      fetchKycStatus(),
      fetchTopUpRequests(),
      fetchMilestones(),
      fetchJobs(),
    ]);
  }, []);

  // Auto-resume existing session on mount
  useEffect(() => {
    const token = window.localStorage.getItem("yekis-api-token");
    if (!token) return;
    api.setToken(token);
    api
      .getMe()
      .then((me) => {
        setUserProfile(me);
        if (isLanguage(me.languagePreference)) {
          setLanguage(me.languagePreference);
        }
        const backendRole = me.role === "ADMIN" ? "ADMIN" : (me.role as Role);
        setRole(backendRole);
        window.localStorage.setItem("yekis-role", backendRole);
        setTelegramAuthStatus("ready");
        loadData();
      })
      .catch(() => {
        api.clearToken();
      });
  }, [loadData]);

  // === Analytics (Telegram Mini App shell) ===
  // initAnalytics() is gated internally: production build only, configured
  // VITE_GA_MEASUREMENT_ID, and analytics cookie consent (CookieBanner below).
  useEffect(() => {
    initAnalytics();
  }, []);

  // === Can this host verify a Telegram credential? ===
  //
  // A Mini App opened on a host with no bot token cannot verify `initData`,
  // so the sign-in always ends in a 503. Finding that out BEFORE the person
  // picks a role turns a dead end into a choice: the phone and password
  // path is offered straight away.
  //
  // The probe is advisory. If it cannot answer, the sign-in is attempted
  // anyway and the server's own error is what the person sees — a failed
  // probe must never remove the only way in.
  useEffect(() => {
    if (!telegram.isTelegram) return;
    let cancelled = false;
    api
      .getOAuthProviders()
      .then((res) => {
        if (cancelled || res.telegram) return;
        setTelegramUnavailable(true);
        // Open the path that works rather than leaving the person on a tab
        // that cannot succeed.
        setShowMobileLogin(true);
      })
      .catch(() => {
        // The server could not be asked. Leave the state alone.
      });
    return () => {
      cancelled = true;
    };
  }, [telegram.isTelegram]);

  // Derived display flags (moved above the effects so they can guard them)
  const isPaymentReturn = window.location.pathname === "/payment/return";
  const isNonTelegram = !telegram.isTelegram;

  // Manual page_view on mini-app screen changes (tab state is this SPA's
  // router). Skipped for the browser build — FullPlatformApp tracks itself.
  useEffect(() => {
    if (isNonTelegram || isPaymentReturn) return;
    if (telegramAuthStatus !== "ready") {
      events.pageView("/mini/welcome");
    } else {
      events.pageView(`/mini/${activeTab}`);
    }
  }, [isNonTelegram, isPaymentReturn, telegramAuthStatus, activeTab]);

  // Auth funnel: fire auth_abandoned when the mobile sign-in/sign-up form is
  // closed (back button) after the user started typing, without completing.
  const mobileAbandonRef = useRef<"login" | "register" | null>(null);
  const markMobileAuthCompletedOrAbandon = useCallback(
    (completed: boolean) => {
      const flow = mobileAbandonRef.current;
      mobileAbandonRef.current = null;
      if (!completed && flow) events.authAbandoned(flow);
    },
    [],
  );
  useEffect(() => {
    if (!showMobileLogin) return;
    if (mobilePhone.trim() || mobilePassword.trim()) {
      mobileAbandonRef.current =
        mobileAuthMode === "signup" ? "register" : "login";
    }
  }, [showMobileLogin, mobileAuthMode, mobilePhone, mobilePassword]);

  const closeMobileLogin = useCallback(() => {
    markMobileAuthCompletedOrAbandon(false);
    setShowMobileLogin(false);
    setTelegramAuthError("");
  }, [markMobileAuthCompletedOrAbandon]);

  // Universal back handler
  const handleUniversalBack = useCallback(() => {
    if (proposalModal.isOpen) {
      setProposalModal((prev) => ({ ...prev, isOpen: false }));
    } else if (telegramAuthStatus !== "ready") {
      markMobileAuthCompletedOrAbandon(false);
      setShowMobileLogin(false);
      setTelegramAuthError("");
    } else if (showJobForm) {
      setShowJobForm(false);
    } else if (activeTab !== "home") {
      setActiveTab("home");
    }
  }, [
    activeTab,
    proposalModal.isOpen,
    showJobForm,
    telegramAuthStatus,
    markMobileAuthCompletedOrAbandon,
  ]);

  // Hook into Telegram WebApp Native Back Button
  useEffect(() => {
    const backButton = telegram.backButton;
    if (!backButton) return;

    const canGoBack =
      proposalModal.isOpen ||
      (telegramAuthStatus !== "ready" && showMobileLogin) ||
      (telegramAuthStatus === "ready" && (activeTab !== "home" || showJobForm));

    if (canGoBack) {
      backButton.show();
      backButton.onClick(handleUniversalBack);
      return () => {
        backButton.offClick(handleUniversalBack);
        backButton.hide();
      };
    } else {
      backButton.hide();
    }
  }, [
    handleUniversalBack,
    proposalModal.isOpen,
    showJobForm,
    showMobileLogin,
    telegram.backButton,
    telegramAuthStatus,
    activeTab,
  ]);

  const startSession = async (selectedRole: Role) => {
    setRole(selectedRole);
    window.localStorage.setItem("yekis-role", selectedRole);
    setTelegramAuthError("");

    if (!telegram.isTelegram || !telegram.initData) {
      setShowMobileLogin(true);
      return;
    }

    // The host already said it cannot verify a Telegram credential. Going
    // through the attempt anyway would only produce a 503 and a dead end.
    if (telegramUnavailable) {
      setShowMobileLogin(true);
      return;
    }

    setTelegramAuthStatus("loading");
    try {
      const freshInitData = getTelegramWebApp()?.initData || telegram.initData;
      const session = await api.loginWithTelegram(
        freshInitData,
        selectedRole,
      );
      api.setSession(session);
      events.login("telegram");
      setTelegramSession(session);
      const backendRole =
        session.user.role === "ADMIN" ? "ADMIN" : selectedRole;
      setRole(backendRole);
      window.localStorage.setItem("yekis-role", backendRole);
      setTelegramAuthStatus("ready");
      await loadData();
    } catch (err) {
      setTelegramAuthStatus("error");
      const msg =
        err instanceof Error ? err.message : "Sign-in could not be completed";
      // The server's machine-readable code rides on `err.code`, and the
      // message it sends is its own vocabulary (`BAD_SIGNATURE`,
      // `STALE_AUTH_DATE`, …). Neither is something a person can act on, so
      // the codes are mapped to sentences here rather than shown raw.
      const code = (err as { code?: string })?.code ?? "";
      const verifyCode = TELEGRAM_VERIFY_CODES.find((c) => msg === c || msg.includes(c));
      if (
        msg.includes("TELEGRAM_BOT_TOKEN") ||
        msg.includes("TELEGRAM_NOT_CONFIGURED")
      ) {
        // The server answered, and the answer is that it cannot verify a
        // Telegram credential here. The person in front of the Mini App
        // cannot act on a bot token, so the message says what is true and
        // the phone and password path is offered instead. The developer
        // detail stays in the server log, where it belongs.
        setTelegramUnavailable(true);
        setTelegramAuthError("");
        setShowMobileLogin(true);
      } else if (
        code === "TELEGRAM_AUTH_FAILED" ||
        msg.includes("signature is invalid") ||
        Boolean(verifyCode)
      ) {
        setTelegramAuthError(
          verifyCode === "STALE_AUTH_DATE"
            ? "This Telegram session has expired. Reload the Mini App, then try Telegram Login again."
            : "This Telegram session could not be verified. It may have expired — reopen the Mini App from the bot, or sign in with your phone number and password.",
        );
      } else {
        setTelegramAuthError(
          // A bare code would read as a machine talking to a machine.
          /^[A-Z][A-Z_]{3,}$/.test(msg)
            ? "Sign-in could not be completed. Try again, or sign in with your phone number and password."
            : `${msg}. Try again or use mobile sign in.`,
        );
      }
    }
  };

  const handleMobileAuth = async () => {
    if (!mobilePhone.trim() || !mobilePassword.trim()) {
      setTelegramAuthError("Please enter both your phone number or email and your password.");
      return;
    }
    if (mobileAuthMode === "signup" && mobilePassword.length < 10) {
      setTelegramAuthError("Password must be at least 10 characters long.");
      return;
    }
    const normalizedPhone = normalizeEthiopianPhone(mobilePhone);
    const isEmailIdentifier = normalizedPhone.includes("@");
    // An address can create an account as well as sign in to one. The
    // address is proven with a six-digit code first, exactly as in the web
    // signup, and the account is created without a number — it gets the
    // reserved placeholder the federated sign-ins use, so no real
    // subscriber's number is written into the PII store.
    if (mobileAuthMode === "signup" && isEmailIdentifier) {
      setTelegramAuthError("");
      setMiniSignupEmail(normalizedPhone);
      return;
    }
    setTelegramAuthStatus("loading");
    setTelegramAuthError("");
    // Registration answers 202 for both new and existing accounts, so the
    // follow-up sign-in is the only thing that can tell the user apart. A
    // failed sign-in after signing up must not disclose whether the account
    // already existed.
    const wasSigningUp = mobileAuthMode === "signup";

    try {
      if (mobileAuthMode === "signup") {
        const dummyEmail = `user.${normalizedPhone.replace(/\D/g, "")}@yekis.local`;
        await api.register({
          phone: normalizedPhone,
          email: dummyEmail,
          password: mobilePassword,
          role: mobileRole,
          languagePreference: language || "en",
          dateOfBirth: "1995-01-01",
          consents: {
            kycDataProcessing: true,
            financialDataProcessing: true,
            platformNotifications: false,
            marketingCommunications: false,
            analytics: false,
          },
        });
        // Analytics: account created (role only — never the phone/email).
        events.signupCompleted(
          mobileRole === "CLIENT"
            ? "client"
            : mobileRole === "BOTH"
              ? "both"
              : "freelancer",
        );
      }

      const res = await api.loginWithMobile({
        identifier: normalizedPhone,
        password: mobilePassword,
      });

      api.setSession(res);
      markMobileAuthCompletedOrAbandon(true);
      events.login("mobile");
      const me = await api.getMe();
      setUserProfile(me);
      const backendRole = me.role === "ADMIN" ? "ADMIN" : (me.role as Role);
      setRole(backendRole);
      window.localStorage.setItem("yekis-role", backendRole);
      setTelegramAuthStatus("ready");
      await loadData();
      // A brand-new account lands in the profile section.
      //
      // The platform asks a new account for its identity and its details
      // until they are there, so it asks in the profile section rather than
      // over the home feed. Signing in to an account that already exists
      // leaves the person where they were.
      if (wasSigningUp) setActiveTab("kyc");
    } catch (err) {
      setTelegramAuthStatus("error");
      const raw = err instanceof Error ? err.message : "Login failed";
      // The server's error code rides on `err.code`; the message it carries
      // is the server's own wording, which is what the person should read.
      const code = (err as { code?: string })?.code ?? "";
      if (raw.includes("INVALID_CREDENTIALS") || raw.includes("401")) {
        setTelegramAuthError(
          wasSigningUp
            ? "We could not create the account. If that phone number is already registered, sign in with the email address you used the first time — or use a different number."
            : "Invalid phone number or password. Please check your credentials.",
        );
      } else if (
        code === "PHONE_IN_USE" ||
        raw.includes("DUPLICATE_USER") ||
        raw.includes("PHONE_IN_USE")
      ) {
        setTelegramAuthError(
          "An account with this phone number already exists. Please switch to Sign In.",
        );
      } else {
        setTelegramAuthError(raw);
      }
    }
  };

  /**
   * Creates the account once its address has been proven.
   *
   * No number was given, so the account is created without one and the
   * server gives it the reserved placeholder the federated sign-ins use. The
   * account can be used immediately; the number has to be claimed before it
   * can receive a payout, and that is a KYC step, not a sign-up one.
   */
  const completeEmailSignup = async () => {
    const address = miniSignupEmail;
    if (!address) return;
    setTelegramAuthStatus("loading");
    setTelegramAuthError("");
    try {
      await api.register({
        email: address,
        password: mobilePassword,
        role: mobileRole,
        languagePreference: language || "en",
        dateOfBirth: "1995-01-01",
        consents: {
          kycDataProcessing: true,
          financialDataProcessing: true,
          platformNotifications: false,
          marketingCommunications: false,
          analytics: false,
        },
      });
      // Analytics: account created (role only — never the address).
      events.signupCompleted(
        mobileRole === "CLIENT"
          ? "client"
          : mobileRole === "BOTH"
            ? "both"
            : "freelancer",
      );

      const res = await api.loginWithMobile({
        identifier: address,
        password: mobilePassword,
      });

      api.setSession(res);
      markMobileAuthCompletedOrAbandon(true);
      events.login("mobile");
      const me = await api.getMe();
      setUserProfile(me);
      const backendRole = me.role === "ADMIN" ? "ADMIN" : (me.role as Role);
      setRole(backendRole);
      window.localStorage.setItem("yekis-role", backendRole);
      setMiniSignupEmail(null);
      setTelegramAuthStatus("ready");
      await loadData();
      // A brand-new account lands in the profile section, the same as the
      // phone sign-up does.
      setActiveTab("kyc");
    } catch (err) {
      setTelegramAuthStatus("error");
      const raw = err instanceof Error ? err.message : "Sign-up failed";
      const code = (err as { code?: string })?.code ?? "";
      const details = (err as { details?: { fieldErrors?: Record<string, string[]> } })?.details;
      if (raw.includes("INVALID_CREDENTIALS") || raw.includes("401")) {
        setTelegramAuthError(
          "We could not create the account. If that email address is already registered, sign in with it instead.",
        );
      } else if (code === "PHONE_IN_USE" || raw.includes("PHONE_IN_USE")) {
        setTelegramAuthError(
          "An account with this phone number already exists. Please switch to Sign In.",
        );
      } else if (code === "VALIDATION_ERROR" || raw.includes("VALIDATION_ERROR")) {
        let fieldMsg = "";
        if (details?.fieldErrors) {
          const parts = Object.entries(details.fieldErrors).map(([field, msgs]) => {
            const label = field === "password" ? "Password" : field === "email" ? "Email" : field;
            return `${label}: ${msgs.join(", ")}`;
          });
          if (parts.length > 0) fieldMsg = parts.join(". ");
        }
        setTelegramAuthError(
          fieldMsg || "Password must be at least 10 characters long. Please click Back to update your password.",
        );
      } else {
        setTelegramAuthError(raw);
      }
    }
  };

  const handleSignOut = () => {
    api.clearToken();
    setTelegramSession(null);
    setUserProfile(null);
    setTelegramAuthStatus("idle");
    setShowMobileLogin(false);
    setActiveTab("home");
    setShowJobForm(false);
  };

  const handleSwitchRole = (newRole: Role) => {
    setRole(newRole);
    window.localStorage.setItem("yekis-role", newRole);
    setActiveTab("home");
    setShowJobForm(false);
  };

  const switchToManualFallback = (p: "TELEBIRR" | "CBE_BIRR" | "M_PESA", amt?: string) => {
    setTopUpMethod("MANUAL");
    setTopUpRail(p);
    if (amt) setTopUpAmount(amt);
    setCheckoutFallback(null);
  };

  const submitCheckoutTopUp = async () => {
    const amount = Number(topUpAmount);
    if (!amount || amount <= 0) {
      alert("Please enter a valid amount.");
      return;
    }
    setIsLoading(true);
    setCheckoutFallback(null);
    try {
      const { redirectUrl, topUpId } = await api.initiateCheckoutTopUp(
        Math.round(amount * 100),
        checkoutRail,
      );

      setTelebirrModal({
        isOpen: true,
        redirectUrl: redirectUrl || null,
        topUpId: topUpId || null,
        amount,
        provider: checkoutRail,
        isSimulating: false,
      });

      if (redirectUrl) {
        const tg = window.Telegram?.WebApp;
        if (isTelegramMiniApp() && tg && typeof tg.openLink === "function") {
          tg.openLink(redirectUrl);
        } else {
          window.open(redirectUrl, "_blank", "noopener,noreferrer");
        }
      }
    } catch (err) {
      const errText = err instanceof Error ? err.message : "Payment gateway request failed";
      setCheckoutFallback({
        amount: topUpAmount.trim(),
        provider: checkoutRail,
        reason: errText,
      });
    } finally {
      setIsLoading(false);
    }
  };

  const submitAttachReceipt = async () => {
    if (!attachingReceiptTopUpId || !attachRefNumber.trim() || !attachReceiptFile) {
      alert("Please enter the reference number and attach the transfer receipt.");
      return;
    }
    setIsLoading(true);
    try {
      const formData = new FormData();
      formData.append("referenceNumber", attachRefNumber.trim());
      formData.append("receipt", attachReceiptFile);
      await api.attachTopUpReceipt(attachingReceiptTopUpId, formData);
      setAttachingReceiptTopUpId(null);
      setAttachRefNumber("");
      setAttachReceiptFile(null);
      await Promise.all([fetchTopUpRequests(), fetchWallet()]);
      alert("Receipt attached successfully! Staff will review and credit your wallet.");
    } catch (err) {
      alert(`Error attaching receipt: ${err instanceof Error ? err.message : "Failed"}`);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Copies a collection account number out of the Mini App. `navigator.clipboard`
   * needs a secure context and a focused document, neither of which the Telegram
   * webview guarantees, so the confirmation only appears once the write resolved.
   */
  const copyAccount = async (accountNumber: string, label: string) => {
    const copied = navigator.clipboard?.writeText(accountNumber);
    if (!copied) {
      alert(
        `Copy did not work in this webview. Select the ${label} account number and copy it manually.`,
      );
      return;
    }
    try {
      await copied;
      alert(`Copied the ${label} account number: ${accountNumber}`);
    } catch {
      alert(
        `Copy did not work in this webview. Select the ${label} account number and copy it manually.`,
      );
    }
  };

  const submitTopUp = async () => {
    const amount = Number(topUpAmount);
    if (!amount || amount <= 0 || !topUpReference || !topUpReceipt) {
      alert("Enter the amount sent, reference number, and receipt.");
      return;
    }
    setIsLoading(true);
    try {
      // Backend contract (topups.routes.ts): provider | amountMinor | referenceNumber | receipt file.
      // The old field names here (amountEtb/rail/senderName/senderReference) never matched and
      // would have been silently dropped by the server's validation.
      const formData = new FormData();
      formData.append("provider", topUpRail);
      formData.append("amountMinor", String(Math.round(amount * 100)));
      formData.append("referenceNumber", topUpReference);
      formData.append("receipt", topUpReceipt);
      await api.createTopUpRequest(formData);
      setTopUpAmount("");
      setTopUpReference("");
      setTopUpReceipt(null);
      await Promise.all([fetchTopUpRequests(), fetchWallet()]);
      alert("Top-up submitted for approval.");
    } catch (err) {
      alert(
        `Error: ${err instanceof Error ? err.message : "Failed to submit top-up"}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const submitKyc = async () => {
    setKycError("");
    setKycSuccess("");
    const effectiveName =
      kycFullName.trim() ||
      [userProfile?.firstName, userProfile?.lastName].filter(Boolean).join(" ").trim() ||
      userProfile?.displayName?.trim() ||
      "";
    if (effectiveName.length < 2) {
      setKycError("Enter your full name as shown on your Fayda ID.");
      document.getElementById("mini-kyc-fullname")?.focus();
      return;
    }
    if (!kycDateOfBirth || new Date(kycDateOfBirth) > new Date()) {
      setKycError("Enter a valid date of birth.");
      document.getElementById("mini-kyc-dob")?.focus();
      return;
    }
    if (
      faydaIdNumber.trim().length < 6 ||
      !faydaIdPhoto ||
      !selfieWithIdPhoto
    ) {
      setKycError("Add your Fayda ID number, ID photo, and selfie holding the ID.");
      if (faydaIdNumber.trim().length < 6) {
        document.getElementById("mini-kyc-fin")?.focus();
      }
      return;
    }
    setIsLoading(true);
    try {
      const formData = new FormData();
      formData.append("fullName", effectiveName);
      formData.append("dateOfBirth", kycDateOfBirth);
      formData.append("faydaIdNumber", faydaIdNumber.trim());
      formData.append("idPhoto", faydaIdPhoto);
      formData.append("selfieWithId", selfieWithIdPhoto);
      const res = await api.submitFreelancerFaydaSelfie(formData);
      setKycFullName("");
      setKycDateOfBirth("");
      setFaydaIdNumber("");
      setFaydaIdPhoto(null);
      setSelfieWithIdPhoto(null);
      setKycStatus(
        res.status === "VERIFIED"
          ? "APPROVED"
          : res.status === "UNDER_REVIEW"
            ? "UNDER_REVIEW"
            : "NOT_SUBMITTED",
      );
      await fetchKycStatus();
      setKycSuccess(
        res.status === "VERIFIED"
          ? "Your Fayda identity is verified."
          : "Your Fayda review has been submitted and is waiting for admin verification.",
      );
    } catch (err) {
      setKycError(
        err instanceof Error ? err.message : "Failed to submit KYC",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateJob = async () => {
    if (
      !jobForm.title.trim() ||
      !jobForm.description.trim() ||
      !jobForm.budgetMin ||
      !jobForm.budgetMax
    ) {
      alert("Please fill in all required job fields.");
      return;
    }
    setIsLoading(true);
    try {
      await api.createJob({
        ...jobForm,
        budgetMin: {
          amountMinor: Number(jobForm.budgetMin) * 100,
          currency: "ETB",
        },
        budgetMax: {
          amountMinor: Number(jobForm.budgetMax) * 100,
          currency: "ETB",
        },
        proposedMilestones: [
          {
            title: "Final Delivery",
            amount: {
              amountMinor: Number(jobForm.budgetMax) * 100,
              currency: "ETB",
            },
            dueDate: jobForm.deadline,
          },
        ],
      });
      setShowJobForm(false);
      setJobForm({
        title: "",
        category: "WEB_APP_DEVELOPMENT",
        description: "",
        budgetMin: "",
        budgetMax: "",
        deadline: getDefaultMilestoneDueDate(),
      });
      events.jobPosted();
      await fetchJobs();
      alert("Job created successfully!");
    } catch (err) {
      alert(
        `Error: ${err instanceof Error ? err.message : "Failed to create job"}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleFundMilestone = async (milestoneId: string) => {
    setIsLoading(true);
    try {
      await api.fundMilestoneFromWallet(milestoneId);
      events.escrowFunded("contract_milestone");
      await fetchMilestones();
      await fetchWallet();
      alert("Milestone funded successfully into escrow!");
    } catch (err) {
      alert(
        `Error: ${err instanceof Error ? err.message : "Failed to fund milestone. Check wallet balance."}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleReleaseMilestone = async (milestoneId: string) => {
    if (
      !confirm(
        "Are you sure you want to approve this delivery and release escrow payment to the freelancer?",
      )
    )
      return;
    setIsLoading(true);
    try {
      await api.acceptMilestone(milestoneId);
      events.milestoneAccepted();
      await fetchMilestones();
      await fetchWallet();
      alert("Milestone accepted and escrow funds released!");
    } catch (err) {
      alert(
        `Error: ${err instanceof Error ? err.message : "Failed to release milestone"}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitDeliverable = async (milestoneId: string) => {
    setIsLoading(true);
    try {
      await api.submitMilestone(milestoneId);
      events.milestoneDelivered();
      alert(
        "Deliverables submitted! The client has been notified to review and release funds.",
      );
      await fetchMilestones();
    } catch (err) {
      alert(
        `Error: ${err instanceof Error ? err.message : "Failed to submit deliverables"}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenProposal = (job: Job) => {
    setJobDetail({ isOpen: false, job: null });
    setProposalModal({
      isOpen: true,
      jobId: job.id,
      jobTitle: job.title,
      amountEtb: String(job.budgetMaxMinor / 100),
      days: "7",
      coverLetter: "",
      attachments: [],
    });
  };

  const handleSendProposal = async () => {
    if (proposalModal.coverLetter.trim().length < 20) {
      alert("Please enter a cover letter of at least 20 characters explaining your approach.");
      return;
    }
    const amount = Number(proposalModal.amountEtb);
    if (!amount || amount <= 0) {
      alert("Please enter a valid amount in ETB.");
      return;
    }
    setIsLoading(true);
    try {
      const attachmentPaths: string[] = [];
      for (const file of proposalModal.attachments) {
        const result = await api.uploadProposalAttachment(proposalModal.jobId, file);
        attachmentPaths.push(result.path);
      }

      await api.submitProposal({
        jobId: proposalModal.jobId,
        coverLetter: proposalModal.coverLetter.trim(),
        quotedAmountMinor: Math.round(amount * 100),
        estimatedDays: Number(proposalModal.days) || 7,
        milestoneBreakdown: [
          {
            title: "Milestone Delivery",
            amountMinor: Math.round(amount * 100),
            dueDate: getDefaultMilestoneDueDate(),
          },
        ],
        attachmentPaths,
      });
      events.proposalSubmitted();
      setProposalModal({
        isOpen: false,
        jobId: "",
        jobTitle: "",
        amountEtb: "",
        days: "7",
        coverLetter: "",
        attachments: [],
      });
      alert("Proposal submitted successfully!");
      await fetchJobs();
    } catch (err) {
      alert(
        `Error: ${err instanceof Error ? err.message : "Failed to submit proposal"}`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  if (isPaymentReturn) {
    return <PaymentReturn />;
  }

  if (isNonTelegram) {
    return <FullPlatformApp />;
  }

  if (telegramAuthStatus !== "ready") {
    return (
      <main className="welcome-screen">
        <div className="welcome-screen-inner">
          {showMobileLogin && (
            <div className="welcome-topbar" style={{ marginBottom: "14px" }}>
              <button
                className="back-btn"
                onClick={closeMobileLogin}
                aria-label="Back"
              >
                <ArrowLeft size={16} /> <span>Back</span>
              </button>
            </div>
          )}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "18px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              <img
                src="/svgviewer-output.svg"
                alt="Yekis Logo"
                className="platform-logo"
                style={{ width: "44px", height: "44px", flexShrink: 0 }}
              />
              <div>
                <p
                  className="eyebrow"
                  style={{
                    margin: "0 0 4px 0",
                    fontSize: "0.75rem",
                    letterSpacing: "0.06em",
                  }}
                >
                  YEKIS JOBS
                </p>
                <h1
                  style={{
                    margin: 0,
                    fontSize: "1.65rem",
                    lineHeight: 1.2,
                    letterSpacing: "-0.02em",
                  }}
                >
                  Work that moves forward.
                </h1>
              </div>
            </div>
            <button
              className="theme-toggle-btn"
              onClick={toggleTheme}
              aria-label={
                theme === "light"
                  ? "Switch to dark mode"
                  : "Switch to light mode"
              }
              style={{ flexShrink: 0 }}
            >
              {theme === "light" ? <Moon size={20} /> : <Sun size={20} />}
            </button>
          </div>

          <p
            className="welcome-copy"
            style={{
              fontSize: "0.92rem",
              lineHeight: 1.5,
              margin: "0 0 24px 0",
              color: "var(--color-text-secondary)",
            }}
          >
            A trusted Ethiopian workspace for finding talent, delivering work,
            and keeping every payment clear.
          </p>

          {!miniSignupEmail && (
            <div
              style={{
                display: "flex",
                width: "100%",
                background: "var(--color-bg-elevated)",
                padding: 5,
                borderRadius: 12,
                border: "1px solid var(--color-border)",
                marginBottom: 20,
              }}
            >
            {!telegramUnavailable && (
              <button
                type="button"
                style={{
                  flex: 1,
                  padding: "12px 14px",
                  borderRadius: 9,
                  border: "none",
                  background: !showMobileLogin
                    ? "var(--color-primary)"
                    : "transparent",
                  color: !showMobileLogin
                    ? "#ffffff"
                    : "var(--color-text-secondary)",
                  fontWeight: 700,
                  fontSize: "0.9rem",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
                onClick={() => {
                  setShowMobileLogin(false);
                  setTelegramAuthError("");
                }}
              >
                Telegram Login
              </button>
            )}
            <button
              type="button"
              style={{
                flex: 1,
                padding: "12px 14px",
                borderRadius: 9,
                border: "none",
                background: showMobileLogin || telegramUnavailable
                  ? "var(--color-primary)"
                  : "transparent",
                color: showMobileLogin || telegramUnavailable
                  ? "#ffffff"
                  : "var(--color-text-secondary)",
                fontWeight: 700,
                fontSize: "0.9rem",
                cursor: "pointer",
                transition: "all 0.2s ease",
              }}
              onClick={() => {
                setShowMobileLogin(true);
                setTelegramAuthError("");
              }}
            >
              {/* The fallback takes an address or a number, for signing in
                  and for signing up, so the label says both. "Mobile Phone"
                  was true when the field took a number only. */}
              Phone or Email
            </button>
            </div>
          )}
          {telegram.unsafeUser && !showMobileLogin && (
            <div
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px",
                padding: "10px 16px",
                background: "var(--color-bg-elevated)",
                borderRadius: "10px",
                border: "1px solid var(--color-border)",
                marginBottom: "22px",
                boxSizing: "border-box",
              }}
            >
              <CheckCircle2
                size={18}
                style={{ color: "var(--color-primary)", flexShrink: 0 }}
              />
              <div
                style={{
                  textAlign: "left",
                  fontSize: "0.88rem",
                  color: "var(--color-text-secondary)",
                }}
              >
                <span>
                  Verified Telegram:{" "}
                  <strong style={{ color: "var(--color-text)" }}>
                    {telegram.unsafeUser.first_name}{" "}
                    {telegram.unsafeUser.last_name || ""}
                  </strong>
                </span>
              </div>
            </div>
          )}
          {telegramAuthStatus === "loading" && (
            <div
              className="role-card selected"
              style={{ width: "100%", textAlign: "center", padding: "20px" }}
            >
              <p style={{ margin: 0, fontWeight: 600 }}>
                Securing your session...
              </p>
            </div>
          )}
          {telegramUnavailable && (
            <div
              style={{
                width: "100%",
                padding: "12px",
                background: "rgba(245, 158, 11, 0.12)",
                border: "1px solid #f59e0b",
                borderRadius: "10px",
                color: "var(--color-text)",
                fontSize: "0.82rem",
                marginBottom: "16px",
                textAlign: "left",
              }}
            >
              <strong>Telegram sign-in is unavailable</strong>
              <p style={{ margin: "4px 0 0 0", lineHeight: 1.4 }}>
                This server cannot verify a Telegram account yet, so signing
                in with Telegram will not work. Use your phone number or
                email address and your password below — it works now, and your
                account is the same one you get everywhere else on Yekis.
              </p>
            </div>
          )}
          {telegramAuthError && (
            <div
              style={{
                width: "100%",
                padding: "12px",
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid #ef4444",
                borderRadius: "10px",
                color: "#ef4444",
                fontSize: "0.82rem",
                marginBottom: "16px",
                textAlign: "left",
              }}
            >
              <strong>Authentication notice:</strong>
              <p style={{ margin: "4px 0 0 0", lineHeight: 1.4 }}>
                {telegramAuthError}
              </p>
              {telegramAuthError.includes("expired") && telegram.isTelegram && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ marginTop: "10px", width: "100%" }}
                  onClick={reloadTelegramMiniApp}
                >
                  Reload Telegram session
                </button>
              )}
            </div>
          )}
          {miniSignupEmail ? (
            <OnboardingVerification
              channel="email"
              target={miniSignupEmail}
              onVerified={() => {
                void completeEmailSignup();
              }}
              onAlreadyRegistered={(msg) => {
                setMiniSignupEmail(null);
                setTelegramAuthStatus("error");
                setTelegramAuthError(msg);
              }}
              onBack={() => {
                setMiniSignupEmail(null);
                setTelegramAuthStatus("idle");
                setTelegramAuthError("");
              }}
            />
          ) : !showMobileLogin ? (
            <div
              className="role-options"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "16px",
                width: "100%",
              }}
            >
              {roleOptions.map((option) => (
                <button
                  className="role-card"
                  key={option.role}
                  onClick={() => startSession(option.role)}
                  disabled={telegramAuthStatus === "loading"}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "16px",
                    padding: "20px 18px",
                    background: "var(--color-bg-elevated)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "16px",
                    textAlign: "left",
                    width: "100%",
                    boxSizing: "border-box",
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                  }}
                >
                  <div
                    style={{
                      width: "48px",
                      height: "48px",
                      borderRadius: "12px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(34, 197, 94, 0.12)",
                      color: "var(--color-primary)",
                      flexShrink: 0,
                    }}
                  >
                    {option.icon}
                  </div>
                  <div style={{ flex: 1 }}>
                    <strong
                      style={{
                        display: "block",
                        fontSize: "1.05rem",
                        color: "var(--color-text)",
                        marginBottom: "5px",
                      }}
                    >
                      {option.title}
                    </strong>
                    <p
                      style={{
                        margin: 0,
                        fontSize: "0.86rem",
                        color: "var(--color-text-secondary)",
                        lineHeight: 1.45,
                      }}
                    >
                      {option.description}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div
              style={{
                width: "100%",
                textAlign: "left",
                background: "var(--color-bg-elevated)",
                padding: "18px",
                borderRadius: "12px",
                border: "1px solid var(--color-border)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "14px",
                }}
              >
                <strong
                  style={{ fontSize: "1rem", color: "var(--color-text)" }}
                >
                  {/* Both modes take an address or a number. "Mobile" was
                      true when the field took a number only. */}
                  {mobileAuthMode === "signin"
                    ? "Sign In with Phone or Email"
                    : "Create an Account"}
                </strong>
                <button
                  type="button"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--color-primary)",
                    fontSize: "0.85rem",
                    cursor: "pointer",
                    fontWeight: 600,
                    minHeight: 44,
                    padding: "6px 8px",
                  }}
                  onClick={() => {
                    const next =
                      mobileAuthMode === "signin" ? "signup" : "signin";
                    setMobileAuthMode(next);
                    if (next === "signup") {
                      events.signupStarted({
                        method: "mobile",
                        user_type:
                          mobileRole === "CLIENT" ? "client" : "freelancer",
                      });
                    }
                  }}
                >
                  {mobileAuthMode === "signin"
                    ? "Need an account? Sign up"
                    : "Have an account? Sign in"}
                </button>
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                }}
              >
                <label
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                    fontSize: "0.82rem",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  Ethiopian Phone Number or Email
                  <input
                    type="text"
                    inputMode="text"
                    autoComplete="username"
                    value={mobilePhone}
                    onChange={(e) => setMobilePhone(e.target.value)}
                    placeholder="0911223344 or you@example.com"
                    style={{
                      padding: "10px",
                      borderRadius: "8px",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-bg)",
                      color: "var(--color-text)",
                    }}
                  />
                </label>

                <label
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                    fontSize: "0.82rem",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  {mobileAuthMode === "signup"
                    ? "Password (min. 10 characters)"
                    : "Password"}
                  <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                    <input
                      type={showMobilePassword ? "text" : "password"}
                      value={mobilePassword}
                      onChange={(e) => setMobilePassword(e.target.value)}
                      placeholder={
                        mobileAuthMode === "signup"
                          ? "Create secure password"
                          : "Enter password"
                      }
                      autoComplete={
                        mobileAuthMode === "signup"
                          ? "new-password"
                          : "current-password"
                      }
                      spellCheck={false}
                      autoCapitalize="none"
                      style={{
                        padding: "10px 44px 10px 10px",
                        borderRadius: "8px",
                        border: "1px solid var(--color-border)",
                        background: "var(--color-bg)",
                        color: "var(--color-text)",
                        width: "100%",
                        boxSizing: "border-box",
                        fontSize: "max(16px, 1rem)",
                      }}
                    />
                    <button
                      type="button"
                      aria-label={showMobilePassword ? "Hide password" : "Show password"}
                      onClick={() => setShowMobilePassword((prev) => !prev)}
                      style={{
                        position: "absolute",
                        right: "2px",
                        background: "none",
                        border: "none",
                        color: "var(--color-text-secondary)",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        minWidth: 44,
                        minHeight: 44,
                      }}
                    >
                      {showMobilePassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {mobileAuthMode === "signup" && (
                    <div style={{ fontSize: "0.76rem", marginTop: "2px" }}>
                      {mobilePassword.length === 0 ? (
                        <span style={{ color: "var(--color-text-secondary)" }}>
                          Minimum 10 characters required
                        </span>
                      ) : mobilePassword.length < 10 ? (
                        <span style={{ color: "var(--color-error, #ef4444)", fontWeight: 600 }}>
                          Requires {10 - mobilePassword.length} more character{10 - mobilePassword.length === 1 ? "" : "s"} ({mobilePassword.length}/10)
                        </span>
                      ) : (
                        <span style={{ color: "var(--color-primary, #22c55e)", fontWeight: 700 }}>
                          Password length requirement met
                        </span>
                      )}
                    </div>
                  )}
                </label>

                {mobileAuthMode === "signup" && (
                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "4px",
                      fontSize: "0.82rem",
                      color: "var(--color-text-secondary)",
                    }}
                  >
                    Account Role
                    <select
                      value={mobileRole}
                      onChange={(e) =>
                        setMobileRole(
                          e.target.value as "CLIENT" | "FREELANCER" | "BOTH",
                        )
                      }
                      style={{
                        padding: "10px",
                        borderRadius: "8px",
                        border: "1px solid var(--color-border)",
                        background: "var(--color-bg)",
                        color: "var(--color-text)",
                      }}
                    >
                      <option value="FREELANCER">
                        Freelancer (Work & Earn)
                      </option>
                      <option value="CLIENT">Client (Hire & Pay Escrow)</option>
                      {/* BOTH is a real UserRole and the backend already
                          accepts it everywhere CLIENT or FREELANCER is
                          required. It was unreachable from this form, so the
                          dual-role code paths could never be exercised by a
                          real signup. */}
                      <option value="BOTH">Client & Freelancer (Both)</option>
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: "8px", width: "100%" }}
                  onClick={handleMobileAuth}
                  disabled={telegramAuthStatus === "loading"}
                >
                  {telegramAuthStatus === "loading"
                    ? "Verifying..."
                    : mobileAuthMode === "signin"
                      ? "Sign In"
                      : "Create Account"}
                </button>
              </div>
            </div>
          )}
        </div>
        <CookieBanner />
      </main>
    );
  }

  const navItems: { tab: Tab; icon: React.ReactNode; label: string }[] =
    role === "FREELANCER"
      ? [
          { tab: "home", icon: <Home size={20} />, label: "Home" },
          { tab: "jobs", icon: <Search size={20} />, label: "Find work" },
          { tab: "escrow", icon: <Briefcase size={20} />, label: "Contracts" },
          { tab: "wallet", icon: <Wallet size={20} />, label: "Wallet" },
          { tab: "kyc", icon: <UserCircle size={20} />, label: "Profile" },
        ]
      : role === "ADMIN"
        ? [
            { tab: "home", icon: <Home size={20} />, label: "Overview" },
            { tab: "escrow", icon: <Briefcase size={20} />, label: "Escrow" },
            {
              tab: "disputes",
              icon: <ShieldAlert size={20} />,
              label: "Cases",
            },
            { tab: "kyc", icon: <UserCircle size={20} />, label: "Team" },
          ]
        : [
            { tab: "home", icon: <Home size={20} />, label: "Home" },
            {
              tab: "jobs",
              icon: <PlusCircle size={20} />,
              label: "Post a job",
            },
            {
              tab: "escrow",
              icon: <Briefcase size={20} />,
              label: "Contracts",
            },
            { tab: "wallet", icon: <Wallet size={20} />, label: "Wallet" },
            { tab: "kyc", icon: <UserCircle size={20} />, label: "Profile" },
          ];

  const displayName =
    userProfile?.phone ||
    userProfile?.email ||
    telegramSession?.telegram.firstName ||
    "Account";

  return (
    <div className="platform-shell mini-platform-shell">
      <CookieBanner />
      {/* Browser-style horizontal tab bar */}
      <nav className="platform-tab-bar" aria-label="Main navigation">
        {/* Brand */}
        <div className="tab-bar-brand">
          <img
            src="/svgviewer-output.svg"
            alt="Yekis Logo"
            className="platform-logo small"
          />
          <strong>Yekis</strong>
        </div>

        {/* Tab strip */}
        <div className="tab-bar-tabs">
          {navItems.map((item) => (
            <button
              key={item.tab}
              className={`tab-bar-tab${activeTab === item.tab ? " active" : ""}`}
              onClick={() => {
                setActiveTab(item.tab);
                setShowJobForm(false);
              }}
              aria-current={activeTab === item.tab ? "page" : undefined}
            >
              <span className="tab-icon">{item.icon}</span>
              <span className="tab-label">{item.label}</span>
              <span className="tab-dot" aria-hidden="true" />
            </button>
          ))}
        </div>

        {/* Right-side actions */}
        <div className="tab-bar-actions">
          <button
            className="theme-toggle-btn"
            onClick={toggleTheme}
            aria-label={
              theme === "light"
                ? "Switch to dark mode"
                : "Switch to light mode"
            }
          >
            {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
          </button>
          <button className="user-menu" onClick={() => setActiveTab("kyc")}>
            <YekisAvatar
              userId={userProfile?.id}
              displayName={displayName}
              email={userProfile?.email}
              size={28}
              animate="hover"
            />
          </button>
        </div>
      </nav>

      <main className="platform-main">
        <header className="platform-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {(activeTab !== "home" || showJobForm || proposalModal.isOpen) && (
              <button
                className="icon-button back-btn"
                aria-label="Go back"
                onClick={handleUniversalBack}
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <div>
              <span className="eyebrow">{formatRole(role)} workspace</span>
              <h1 style={{ fontSize: "1.25rem", margin: 0 }}>
                {showJobForm
                  ? "New Job Brief"
                  : proposalModal.isOpen
                    ? "Submit Proposal"
                    : activeTab === "home"
                      ? "Good day"
                      : navItems.find((item) => item.tab === activeTab)
                          ?.label || "Yekis"}
              </h1>
            </div>
          </div>
        </header>

        {/* Job Detail View */}
        {jobDetail.isOpen && jobDetail.job && (
          <section className="platform-content">
            <section className="panel job-detail-panel">
              <div className="panel-heading" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h2>Job Details</h2>
                <button
                  type="button"
                  aria-label="Close job details"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--color-text-secondary)",
                    cursor: "pointer",
                    minWidth: 44,
                    minHeight: 44,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  onClick={() => setJobDetail({ isOpen: false, job: null })}
                >
                  <X size={20} />
                </button>
              </div>
              <div style={{ marginTop: 16 }}>
                <h2>{jobDetail.job.title}</h2>
                <div className="job-meta">
                  <span className="status-pill">Open</span>
                  <span>Budget: ETB {(jobDetail.job.budgetMinMinor / 100).toLocaleString()} – {(jobDetail.job.budgetMaxMinor / 100).toLocaleString()}</span>
                  <span>Deadline: {new Date(jobDetail.job.deadline).toLocaleDateString()}</span>
                </div>
                <h4>Description</h4>
                <p>{jobDetail.job.description}</p>
                {jobDetail.job.proposedMilestones && (
                  <>
                    <h4>Proposed Milestones</h4>
                    <pre style={{ background: "var(--color-bg-subtle)", padding: 12, borderRadius: 8, fontSize: "0.85rem", overflow: "auto", whiteSpace: "pre-wrap" }}>
                      {JSON.stringify(jobDetail.job.proposedMilestones, null, 2)}
                    </pre>
                  </>
                )}
              </div>
              <div style={{ marginTop: 24, display: "flex", gap: 12 }}>
                <button
                  className="btn-primary"
                  onClick={() => handleOpenProposal(jobDetail.job!)}
                >
                  Apply Now
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => setJobDetail({ isOpen: false, job: null })}
                >
                  Back
                </button>
              </div>
            </section>
          </section>
        )}

        {/* Telebirr Top-Up Pop-Up / Modal */}
        {telebirrModal.isOpen && (
          <section className="platform-content">
            <section className="panel" style={{ maxWidth: 480, margin: "0 auto" }}>
              <div
                className="panel-heading"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "1px solid var(--color-border)",
                  paddingBottom: 12,
                  marginBottom: 16,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <img
                    src={
                      telebirrModal.provider === "TELEBIRR"
                        ? "/payment/Telebirr.png"
                        : telebirrModal.provider === "CBE_BIRR"
                          ? "/payment/cbe payment.jpg"
                          : "/payment/mpesa.svg"
                    }
                    alt={
                      telebirrModal.provider === "TELEBIRR"
                        ? "Telebirr"
                        : telebirrModal.provider === "CBE_BIRR"
                          ? "CBE Birr"
                          : "M-Pesa"
                    }
                    style={{ width: 28, height: 28, objectFit: "contain", borderRadius: 4, background: "#fff" }}
                  />
                  <h2 style={{ margin: 0, fontSize: "1.2rem" }}>
                    {telebirrModal.provider === "TELEBIRR"
                      ? "Telebirr Checkout"
                      : telebirrModal.provider === "CBE_BIRR"
                        ? "CBE Birr Checkout"
                        : "M-Pesa Checkout"}
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label="Close checkout"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--color-text-secondary)",
                    cursor: "pointer",
                    minWidth: 44,
                    minHeight: 44,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  onClick={() => setTelebirrModal((prev) => ({ ...prev, isOpen: false }))}
                >
                  <X size={20} />
                </button>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div
                  style={{
                    background: "var(--color-bg)",
                    padding: "16px",
                    borderRadius: "12px",
                    border: "1px solid var(--color-border)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <div>
                    <span style={{ fontSize: "0.8rem", color: "var(--color-text-secondary)" }}>
                      Top-up Amount
                    </span>
                    <strong style={{ display: "block", fontSize: "1.4rem", color: "var(--color-primary)" }}>
                      ETB {telebirrModal.amount.toLocaleString()}
                    </strong>
                  </div>
                  <span
                    style={{
                      background: "rgba(34, 197, 94, 0.12)",
                      color: "var(--color-primary)",
                      padding: "4px 10px",
                      borderRadius: 20,
                      fontSize: "0.78rem",
                      fontWeight: 600,
                    }}
                  >
                    Instant Checkout
                  </span>
                </div>

                <div
                  style={{
                    fontSize: "0.85rem",
                    color: "var(--color-text-secondary)",
                    lineHeight: 1.5,
                    padding: "12px 14px",
                    borderRadius: 10,
                    background: "var(--color-bg-elevated)",
                    border: "1px solid var(--color-border)",
                  }}
                >
                  {telebirrModal.redirectUrl ? (
                    <p style={{ margin: "0 0 8px 0" }}>
                      {telebirrModal.provider === "TELEBIRR"
                        ? "Telebirr"
                        : telebirrModal.provider === "CBE_BIRR"
                          ? "CBE Birr"
                          : "Safaricom M-Pesa"}{" "}
                      payment gateway was launched in your browser. Complete the payment there, or use sandbox simulation below:
                    </p>
                  ) : import.meta.env.DEV ? (
                    <p style={{ margin: "0 0 8px 0" }}>
                      {telebirrModal.provider === "TELEBIRR"
                        ? "Telebirr"
                        : telebirrModal.provider === "CBE_BIRR"
                          ? "CBE Birr"
                          : "Safaricom M-Pesa"}{" "}
                      live gateway credentials are not configured in this local environment, so a sandbox session was created. Click <strong>Simulate Instant Payment</strong> below or attach a manual receipt.
                    </p>
                  ) : (
                    <p style={{ margin: "0 0 8px 0" }}>
                      The payment gateway did not return a hosted checkout link for this session. Transfer via Manual Transfer or attach your receipt in Recent top-ups.
                    </p>
                  )}
                  {import.meta.env.DEV && (
                    <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--color-text-tertiary)" }}>
                      <strong>Note for Dev/Testing:</strong> In sandbox environments, entering real customer numbers may fail. Click <strong>Simulate Instant Payment</strong> below to approve without sandbox phone numbers.
                    </p>
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
                  {telebirrModal.redirectUrl && (
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ width: "100%", justifyContent: "center" }}
                      onClick={() => {
                        const tg = window.Telegram?.WebApp;
                        if (isTelegramMiniApp() && tg && typeof tg.openLink === "function") {
                          tg.openLink(telebirrModal.redirectUrl!);
                        } else {
                          window.open(telebirrModal.redirectUrl!, "_blank", "noopener,noreferrer");
                        }
                      }}
                    >
                      Re-open {telebirrModal.provider === "TELEBIRR" ? "Telebirr" : telebirrModal.provider === "CBE_BIRR" ? "CBE Birr" : "M-Pesa"} Paygate
                    </button>
                  )}

                  {/* Dev-only: the backend disables this endpoint in production.
                      Hidden from production builds so real users never see a
                      "get free money" button. */}
                  {import.meta.env.DEV && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ width: "100%", justifyContent: "center" }}
                      disabled={telebirrModal.isSimulating}
                      onClick={async () => {
                        if (!telebirrModal.topUpId) return;
                        setTelebirrModal((prev) => ({ ...prev, isSimulating: true }));
                        try {
                          await api.simulateTopUpSuccess(telebirrModal.topUpId);
                          alert(`Success! ETB ${telebirrModal.amount.toLocaleString()} credited to your wallet.`);
                          setTelebirrModal((prev) => ({ ...prev, isOpen: false, isSimulating: false }));
                          await fetchWallet();
                          await fetchTopUpRequests();
                        } catch (err) {
                          alert(`Simulation error: ${err instanceof Error ? err.message : "Failed"}`);
                          setTelebirrModal((prev) => ({ ...prev, isSimulating: false }));
                        }
                      }}
                    >
                      {telebirrModal.isSimulating ? "Processing..." : "Simulate Instant Payment (Sandbox)"}
                    </button>
                  )}

                  <button
                    type="button"
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--color-text-secondary)",
                      cursor: "pointer",
                      fontSize: "0.85rem",
                      padding: "8px",
                    }}
                    onClick={() => setTelebirrModal((prev) => ({ ...prev, isOpen: false }))}
                  >
                    Close
                  </button>
                </div>
              </div>
            </section>
          </section>
        )}

        {/* Manual Verification Receipt Attachment Modal */}
        {attachingReceiptTopUpId && (
          <section className="platform-content">
            <section className="panel" style={{ maxWidth: 480, margin: "0 auto" }}>
              <div
                className="panel-heading"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "1px solid var(--color-border)",
                  paddingBottom: 12,
                  marginBottom: 16,
                }}
              >
                <div>
                  <p className="eyebrow" style={{ margin: "0 0 2px 0" }}>Manual Fallback</p>
                  <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Attach Payment Receipt</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close receipt attachment"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--color-text-secondary)",
                    cursor: "pointer",
                    minWidth: 44,
                    minHeight: 44,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  onClick={() => setAttachingReceiptTopUpId(null)}
                >
                  <X size={20} />
                </button>
              </div>

              <p style={{ fontSize: "0.85rem", color: "var(--text-secondary)", marginBottom: 14 }}>
                If your automated payment was completed or delayed, submit your reference number and receipt here. Our operations team will promptly review and credit your balance.
              </p>

              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <label>
                  Transaction Reference Number
                  <input
                    value={attachRefNumber}
                    onChange={(e) => setAttachRefNumber(e.target.value)}
                    placeholder="e.g. TB-12345 or CBE-REF"
                  />
                </label>

                <div className="flex flex-col gap-1.5">
                  <FileUploader
                    compact
                    showCard={false}
                    showHeader={false}
                    maxFiles={1}
                    accept="image/*,.pdf"
                    label="Receipt File (Image or PDF)"
                    acceptedLabel="JPG, PNG, WebP or PDF · up to 10 MB"
                    dropSubtitle="Upload a clear photo or PDF of your payment receipt"
                    maxSizeMB={10}
                    value={attachReceiptFile}
                    onFileSelect={(file) => setAttachReceiptFile(file)}
                    showFooter={false}
                    showEncryptionBadge={true}
                  />
                </div>

                <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1, justifyContent: "center" }}
                    onClick={submitAttachReceipt}
                    disabled={isLoading}
                  >
                    {isLoading ? "Submitting..." : "Submit to Staff Queue"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setAttachingReceiptTopUpId(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </section>
          </section>
        )}

        {/* Proposal Submission Modal */}
        {proposalModal.isOpen && (
          <section className="platform-content">
            <section className="panel job-form">
              <div
                className="panel-heading"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <h2>Send Proposal</h2>
                <button
                  type="button"
                  aria-label="Close proposal modal"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--color-text-secondary)",
                    cursor: "pointer",
                    minWidth: 44,
                    minHeight: 44,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  onClick={() =>
                    setProposalModal((prev) => ({ ...prev, isOpen: false }))
                  }
                >
                  <X size={20} />
                </button>
              </div>
              <div
                style={{
                  padding: "8px 0 14px",
                  borderBottom: "1px solid var(--color-border)",
                  marginBottom: 16,
                }}
              >
                <span className="eyebrow">Target Job</span>
                <h3 style={{ margin: "4px 0 0", color: "var(--color-text)" }}>
                  {proposalModal.jobTitle}
                </h3>
              </div>
              <div className="form-grid">
                <label>
                  Your Quote (ETB)
                  <input
                    type="number"
                    value={proposalModal.amountEtb}
                    onChange={(e) =>
                      setProposalModal((prev) => ({
                        ...prev,
                        amountEtb: e.target.value,
                      }))
                    }
                    placeholder="e.g. 15000"
                    required
                  />
                </label>
                <label>
                  Estimated Timeline (Days)
                  <input
                    type="number"
                    value={proposalModal.days}
                    onChange={(e) =>
                      setProposalModal((prev) => ({
                        ...prev,
                        days: e.target.value,
                      }))
                    }
                    placeholder="e.g. 7"
                    required
                  />
                </label>
                <label className="form-wide">
                  Cover Letter & Approach
                  <textarea
                    rows={4}
                    value={proposalModal.coverLetter}
                    onChange={(e) =>
                      setProposalModal((prev) => ({
                        ...prev,
                        coverLetter: e.target.value,
                      }))
                    }
                    onFocus={() => {
                      if (window.Telegram?.WebApp) {
                        window.Telegram.WebApp.expand();
                      }
                    }}
                    autoComplete="off"
                    placeholder="Explain your relevant experience, milestone breakdown, and timeline..."
                    required
                  />
                </label>
              </div>

              <div className="proposal-attachments form-wide" style={{ marginTop: 8 }}>
                <FileUploader
                  compact
                  showCard={false}
                  showHeader={false}
                  maxFiles={6}
                  accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                  label="Attach Files"
                  acceptedLabel="PDF, DOCX, PNG, JPG · up to 25 MB each"
                  dropSubtitle="Attach supporting documents or images"
                  maxSizeMB={25}
                  value={proposalModal.attachments}
                  onFilesChange={(files) =>
                    setProposalModal((prev) => ({
                      ...prev,
                      attachments: files,
                    }))
                  }
                  showFooter={false}
                  showEncryptionBadge={true}
                />
              </div>

              <div style={{ marginTop: 16, display: "flex", gap: 10 }}>
                <button
                  className="btn-primary"
                  onClick={handleSendProposal}
                  disabled={isLoading}
                >
                  {isLoading ? "Submitting..." : "Send Proposal"}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() =>
                    setProposalModal((prev) => ({ ...prev, isOpen: false }))
                  }
                >
                  Cancel
                </button>
              </div>
            </section>
          </section>
        )}

        {showJobForm && !proposalModal.isOpen && !jobDetail.isOpen ? (
          <section className="platform-content">
            <section className="panel job-form">
              <div className="panel-heading">
                <h2>Create Job Brief</h2>
              </div>
              <div className="form-grid">
                <label>
                  Title
                  <input
                    value={jobForm.title}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, title: e.target.value })
                    }
                    placeholder="e.g. Need a modern mobile UI design"
                    required
                  />
                </label>
                <label>
                  Category
                  <select
                    value={jobForm.category}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, category: e.target.value })
                    }
                  >
                    <option value="WEB_APP_DEVELOPMENT">
                      Web App Development
                    </option>
                    <option value="GRAPHIC_DESIGN">Graphic Design</option>
                    <option value="DIGITAL_MARKETING">Digital Marketing</option>
                    <option value="CONTENT_WRITING">Content Writing</option>
                    <option value="TRANSLATION">Translation</option>
                    <option value="DATA_ENTRY">Data Entry</option>
                    <option value="VIDEO_PRODUCTION">Video Production</option>
                    <option value="ACCOUNTING_BOOKKEEPING">
                      Accounting &amp; Bookkeeping
                    </option>
                    <option value="LEGAL_RESEARCH">Legal Research</option>
                    <option value="DATA_ANALYTICS">Data Analytics</option>
                  </select>
                </label>
                <label className="form-wide">
                  Description
                  <textarea
                    rows={4}
                    value={jobForm.description}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, description: e.target.value })
                    }
                    placeholder="Describe the outcome, expectations, and deliverables..."
                    required
                  />
                </label>
                <label>
                  Min Budget (ETB)
                  <input
                    type="number"
                    value={jobForm.budgetMin}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, budgetMin: e.target.value })
                    }
                    placeholder="e.g. 5000"
                    required
                  />
                </label>
                <label>
                  Max Budget (ETB)
                  <input
                    type="number"
                    value={jobForm.budgetMax}
                    onChange={(e) =>
                      setJobForm({ ...jobForm, budgetMax: e.target.value })
                    }
                    placeholder="e.g. 15000"
                    required
                  />
                </label>
              </div>
              <div style={{ marginTop: 16, display: "flex", gap: 10 }}>
                <button
                  className="btn-primary"
                  onClick={handleCreateJob}
                  disabled={isLoading}
                >
                  {isLoading ? "Creating..." : "Publish Job"}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => setShowJobForm(false)}
                >
                  Cancel
                </button>
              </div>
            </section>
          </section>
        ) : (
          !proposalModal.isOpen && !jobDetail.isOpen && (
            <>
              {activeTab === "home" && (
                <section className="platform-content">
                  <div className="overview-hero">
                    <div>
                      <p className="eyebrow">
                        {role === "ADMIN"
                          ? "Operations desk"
                          : "Good to have you here"}
                      </p>
                      <h2>
                        {role === "FREELANCER"
                          ? "Find your next win"
                          : role === "ADMIN"
                            ? "Keep the marketplace moving"
                            : "Build something great"}
                      </h2>
                      <p>
                        {role === "FREELANCER"
                          ? "Browse work that matches your skills and keep delivery on track."
                          : role === "ADMIN"
                            ? "Review activity, protect payments, and support both sides."
                            : "Turn a clear brief into work you are proud of."}
                      </p>
                    </div>
                    {role === "CLIENT" && (
                      <button
                        className="btn-primary"
                        onClick={() => {
                          setActiveTab("jobs");
                          setShowJobForm(true);
                        }}
                      >
                        Post a job <PlusCircle size={16} />
                      </button>
                    )}
                    {role === "FREELANCER" && (
                      <button
                        className="btn-primary"
                        onClick={() => setActiveTab("jobs")}
                      >
                        Find work <Search size={16} />
                      </button>
                    )}
                  </div>

                  <div className="platform-metrics">
                    <article
                      className="metric-card"
                      onClick={() => setActiveTab("wallet")}
                      style={{ cursor: "pointer" }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <small>Wallet balance</small>
                        <Wallet size={14} style={{ color: "var(--color-primary)" }} />
                      </div>
                      <strong>ETB {walletBalance.toLocaleString()}</strong>
                      <span>Approved &bull; Tap to open</span>
                    </article>

                    <article
                      className="metric-card"
                      onClick={() => setActiveTab("escrow")}
                      style={{ cursor: "pointer" }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <small>
                          {role === "ADMIN" ? "Needs review" : "Active work"}
                        </small>
                        <Briefcase size={14} style={{ color: "var(--color-primary)" }} />
                      </div>
                      <strong>
                        {role === "ADMIN"
                          ? topUpRequests.filter(
                              (item) => item.status === "PENDING_REVIEW" || item.status === "PENDING",
                            ).length
                          : milestones.filter(
                              (item) => item.escrowState !== "RELEASED",
                            ).length}
                      </strong>
                      <span>
                        {role === "ADMIN" ? "Receipts in queue" : "Milestones"}
                      </span>
                    </article>

                    <article
                      className="metric-card"
                      onClick={() => setActiveTab("jobs")}
                      style={{ cursor: "pointer" }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <small>Open jobs</small>
                        <Search size={14} style={{ color: "var(--color-primary)" }} />
                      </div>
                      <strong>{jobs.length}</strong>
                      <span>Opportunities</span>
                    </article>

                    <article
                      className="metric-card"
                      onClick={() =>
                        setActiveTab(role === "ADMIN" ? "disputes" : "kyc")
                      }
                      style={{ cursor: "pointer" }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <small>
                          {role === "ADMIN"
                            ? "Disputes"
                            : "Identity"}
                        </small>
                        <UserCircle size={14} style={{ color: "var(--color-primary)" }} />
                      </div>
                      <strong>
                        {role === "ADMIN"
                          ? milestones.filter((m) => m.escrowState === "DISPUTED").length
                          : kycStatus === "APPROVED"
                            ? "Verified"
                            : kycStatus === "UNDER_REVIEW"
                              ? "In Review"
                              : "Required"}
                      </strong>
                      <span>
                        {role === "ADMIN"
                          ? "Disputed milestones"
                          : kycStatus === "APPROVED"
                            ? "Payouts active"
                            : "Fayda ID verification"}
                      </span>
                    </article>
                  </div>

                  <div className="platform-grid">
                    {role === "CLIENT" && (
                      <section className="panel">
                        <div className="panel-heading">
                          <h2>Your workspace</h2>
                          <button onClick={() => setActiveTab("escrow")}>
                            See all
                          </button>
                        </div>
                        <div className="quick-grid">
                          <button
                            onClick={() => {
                              setActiveTab("jobs");
                              setShowJobForm(true);
                            }}
                          >
                            <span>
                              <PlusCircle size={20} />
                            </span>
                            <strong>Post a job</strong>
                            <small>Start a brief</small>
                          </button>
                          <button onClick={() => setActiveTab("wallet")}>
                            <span>
                              <Wallet size={20} />
                            </span>
                            <strong>Add funds</strong>
                            <small>Upload a receipt</small>
                          </button>
                        </div>
                      </section>
                    )}
                    {role === "FREELANCER" && (
                      <section className="panel">
                        <div className="panel-heading">
                          <h2>Next steps</h2>
                        </div>
                        <div className="list-card">
                          <button onClick={() => setActiveTab("jobs")}>
                            <span className="list-icon">
                              <Search size={20} />
                            </span>
                            <span>
                              <strong>Browse open jobs</strong>
                              <small>
                                {jobs.length || "New"} opportunities waiting
                              </small>
                            </span>
                            <b>›</b>
                          </button>
                          <button onClick={() => setActiveTab("kyc")}>
                            <span className="list-icon">
                              <UserCircle size={20} />
                            </span>
                            <span>
                              <strong>Complete identity review</strong>
                              <small>
                                {kycStatus === "APPROVED"
                                  ? "Verified for payouts"
                                  : "Fayda review required for payouts"}
                              </small>
                            </span>
                            <b>›</b>
                          </button>
                        </div>
                      </section>
                    )}
                    {role === "ADMIN" && (
                      <section className="panel">
                        <div className="panel-heading">
                          <h2>Review queue</h2>
                          <button onClick={() => setActiveTab("wallet")}>
                            Open queue
                          </button>
                        </div>
                        <div className="list-card">
                          <button onClick={() => setActiveTab("wallet")}>
                            <span className="list-icon">
                              <Wallet size={20} />
                            </span>
                            <span>
                              <strong>Top-up receipts</strong>
                              <small>
                                {
                                  topUpRequests.filter(
                                    (item) => item.status === "PENDING_REVIEW" || item.status === "PENDING",
                                  ).length
                                }{" "}
                                pending approval
                              </small>
                            </span>
                            <b>›</b>
                          </button>
                          <button onClick={() => setActiveTab("kyc")}>
                            <span className="list-icon">
                              <UserCircle size={20} />
                            </span>
                            <span>
                              <strong>Identity reviews</strong>
                              <small>Fayda ID and selfie submissions</small>
                            </span>
                            <b>›</b>
                          </button>
                        </div>
                      </section>
                    )}
                  </div>
                </section>
              )}

              {activeTab === "jobs" && (
                <section className="platform-content">
                  <div className="content-toolbar">
                    <div>
                      <h2>
                        {role === "CLIENT" ? "Job postings" : "Find work"}
                      </h2>
                      <p>
                        {role === "CLIENT"
                          ? "Share your brief and let the right freelancer come to you."
                          : "Browse open opportunities across the marketplace."}
                      </p>
                    </div>
                    {role === "CLIENT" && (
                      <button
                        className="btn-primary"
                        onClick={() => setShowJobForm(true)}
                      >
                        Create job brief <PlusCircle size={16} />
                      </button>
                    )}
                  </div>
                  <div className="job-list">
                    {jobs.length === 0 ? (
                      <p className="empty-state">
                        No open jobs at the moment. Check back soon.
                      </p>
                    ) : (
                      jobs.map((job) => (
                        <article className="job-platform-card" key={job.id}>
                          <div>
                            <div className="job-card-topline">
                              <span className="status-pill">Open</span>
                              <span className="job-category-label">
                                {job.category.replaceAll("_", " ")}
                              </span>
                            </div>
                            <h3>{job.title}</h3>
                            <p className="job-card-description">{job.description}</p>
                            <div className="job-card-meta">
                              <span>ETB {(job.budgetMinMinor / 100).toLocaleString()} – {(job.budgetMaxMinor / 100).toLocaleString()}</span>
                              <span>Due {new Date(job.deadline).toLocaleDateString()}</span>
                            </div>
                          </div>
                          {role === "FREELANCER" && (
                            <button
                              className="btn-primary"
                              onClick={() => handleOpenProposal(job)}
                              disabled={isLoading}
                            >
                              Send proposal
                            </button>
                          )}
                        </article>
                      ))
                    )}
                  </div>
                </section>
              )}

              {activeTab === "escrow" && (
                <section className="platform-content">
                  <div className="content-toolbar">
                    <div>
                      <h2>
                        {role === "CLIENT" ? "Your contracts" : "Your work"}
                      </h2>
                      <p>
                        Track milestone delivery, escrow funding, and payouts.
                      </p>
                    </div>
                  </div>
                  <div className="contract-table">
                    <div className="table-head">
                      <span>Milestone</span>
                      <span>Amount</span>
                      <span>Status</span>
                      <span>Action</span>
                    </div>
                    {milestones.length === 0 ? (
                      <p className="empty-state">
                        No milestones yet. Your active contracts will appear
                        here.
                      </p>
                    ) : (
                      milestones.map((milestone) => (
                        <div className="table-row" key={milestone.id}>
                          <strong>{milestone.title}</strong>
                          <span>
                            ETB {(milestone.amountMinor / 100).toLocaleString()}
                          </span>
                          <span className="status-pill">
                            {milestone.escrowState.replaceAll("_", " ")}
                          </span>
                          <span>
                            {milestone.escrowState === "PAYMENT_PENDING" &&
                              role === "CLIENT" && (
                                <button
                                  className="btn-primary"
                                  onClick={() =>
                                    handleFundMilestone(milestone.id)
                                  }
                                  disabled={isLoading}
                                >
                                  Fund Escrow
                                </button>
                              )}
                            {milestone.escrowState === "FUNDED" &&
                              role === "FREELANCER" && (
                                <button
                                  className="btn-primary"
                                  onClick={() =>
                                    handleSubmitDeliverable(milestone.id)
                                  }
                                  disabled={isLoading}
                                >
                                  Submit Work
                                </button>
                              )}
                            {milestone.escrowState === "SUBMITTED_FOR_REVIEW" &&
                              role === "CLIENT" && (
                                <button
                                  className="btn-primary"
                                  onClick={() =>
                                    handleReleaseMilestone(milestone.id)
                                  }
                                  disabled={isLoading}
                                >
                                  Accept & Release
                                </button>
                              )}
                            {milestone.escrowState === "RELEASED" && (
                              <span
                                style={{
                                  color: "var(--color-primary)",
                                  fontWeight: 600,
                                  fontSize: "0.8rem",
                                }}
                              >
                                Completed
                              </span>
                            )}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              )}

              {activeTab === "wallet" && (
                <section className="platform-content">
                  <div className="wallet-hero">
                    <div>
                      <p className="eyebrow">Available balance</p>
                      <strong>ETB {walletBalance.toLocaleString()}</strong>
                      <span>Approved funds</span>
                    </div>
                  </div>
                  <div className="platform-grid">
                    <section className="panel">
                      <div className="panel-heading">
                        <h2>Add Funds</h2>
                      </div>
                      <div className="tabs tx-tab-group" role="tablist" aria-label="Top-up method" style={{ marginBottom: 16 }}>
                        <button
                          type="button"
                          role="tab"
                          id="app-topup-tab-instant"
                          aria-selected={topUpMethod === "INSTANT"}
                          className={`tx-tab-btn ${topUpMethod === "INSTANT" ? "active" : ""}`}
                          onClick={() => setTopUpMethod("INSTANT")}
                        >
                          Instant Checkout
                        </button>
                        <button
                          type="button"
                          role="tab"
                          id="app-topup-tab-manual"
                          aria-selected={topUpMethod === "MANUAL"}
                          className={`tx-tab-btn ${topUpMethod === "MANUAL" ? "active" : ""}`}
                          onClick={() => setTopUpMethod("MANUAL")}
                        >
                          Manual Transfer
                        </button>
                      </div>

                      {topUpMethod === "INSTANT" ? (
                        <>
                          <p style={{ marginBottom: 14, color: "var(--text-secondary)", fontSize: "0.85rem" }}>
                            Pay with instant mobile checkout. Your wallet will be credited automatically.
                          </p>

                          <div className="mini-checkout-rail-grid">
                            <button
                              type="button"
                              className={checkoutRail === "TELEBIRR" ? "payment-account selected" : "payment-account"}
                              style={{ padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}
                              onClick={() => {
                                setCheckoutRail("TELEBIRR");
                                setCheckoutFallback(null);
                              }}
                            >
                              <img src="/payment/Telebirr.png" alt="Telebirr" style={{ width: 36, height: 36, objectFit: "contain" }} />
                              <span style={{ fontSize: "0.8rem", fontWeight: 600 }}>Telebirr</span>
                            </button>
                            <button
                              type="button"
                              className={checkoutRail === "CBE_BIRR" ? "payment-account selected" : "payment-account"}
                              style={{ padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}
                              onClick={() => {
                                setCheckoutRail("CBE_BIRR");
                                setCheckoutFallback(null);
                              }}
                            >
                              <img src="/payment/cbe payment.jpg" alt="CBE Birr" style={{ width: 36, height: 36, objectFit: "cover", borderRadius: 4 }} />
                              <span style={{ fontSize: "0.8rem", fontWeight: 600 }}>CBE Birr</span>
                            </button>
                            <button
                              type="button"
                              className={checkoutRail === "M_PESA" ? "payment-account selected" : "payment-account"}
                              style={{ padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}
                              onClick={() => {
                                setCheckoutRail("M_PESA");
                                setCheckoutFallback(null);
                              }}
                            >
                              <img src="/payment/mpesa.svg" alt="M-Pesa" style={{ width: 36, height: 36, objectFit: "contain" }} />
                              <span style={{ fontSize: "0.8rem", fontWeight: 600 }}>M-Pesa</span>
                            </button>
                          </div>

                          <label>
                            Amount to add (ETB)
                            <input
                              value={topUpAmount}
                              onChange={(event) => setTopUpAmount(event.target.value)}
                              inputMode="decimal"
                              placeholder="e.g. 1000"
                            />
                          </label>

                          {checkoutFallback && (
                            <div
                              style={{
                                marginTop: 12,
                                padding: 12,
                                borderRadius: 8,
                                background: "rgba(239, 68, 68, 0.08)",
                                border: "1px solid rgba(239, 68, 68, 0.25)",
                              }}
                            >
                              <p style={{ margin: "0 0 6px 0", fontSize: "0.85rem", color: "#dc2626", fontWeight: 600 }}>
                                Gateway unreachable: {checkoutFallback.reason}
                              </p>
                              <p style={{ margin: "0 0 10px 0", fontSize: "0.8rem", color: "var(--text-secondary)", lineHeight: 1.4 }}>
                                Don't let an API outage stop you! Switch to manual verification to transfer directly and attach your receipt for immediate staff credit.
                              </p>
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ width: "100%", justifyContent: "center", fontSize: "0.85rem", padding: "8px 12px" }}
                                onClick={() => switchToManualFallback(checkoutFallback.provider, checkoutFallback.amount)}
                              >
                                Switch to Manual Verification →
                              </button>
                            </div>
                          )}

                          <button
                            className="btn-primary"
                            style={{ marginTop: 16, width: "100%", display: "flex", justifyContent: "center" }}
                            onClick={submitCheckoutTopUp}
                            disabled={isLoading}
                          >
                            <img
                              src={
                                checkoutRail === "TELEBIRR"
                                  ? "/payment/Telebirr.png"
                                  : checkoutRail === "CBE_BIRR"
                                    ? "/payment/cbe payment.jpg"
                                    : "/payment/mpesa.svg"
                              }
                              alt=""
                              style={{ width: 24, height: 24, objectFit: "contain", marginRight: 8, background: "#fff", borderRadius: 4 }}
                            />
                            {isLoading
                              ? "Starting checkout..."
                              : `Pay with ${checkoutRail === "TELEBIRR" ? "Telebirr" : checkoutRail === "CBE_BIRR" ? "CBE Birr" : "M-Pesa"}`}
                          </button>
                        </>
                      ) : (
                        <>
                          <p
                            style={{
                              marginBottom: 14,
                              color: "var(--text-secondary)",
                              fontSize: "0.85rem",
                            }}
                          >
                            Send money to one of the accounts below, then upload
                            your receipt for approval.
                          </p>
                          {/* The same "Add money" pattern as the browser wallet: the rail choice, one
                              selected-account card, then the amount and the reference, then the
                              receipt. The fields come first because they are what the payer has
                              to type; a stacked card per rail buried them. */}
                          <p className="mini-pay-intro">
                            Choose where you sent the money, then enter the payment details
                            from your receipt.
                          </p>
                          <div className="mini-pay-rails" role="group" aria-label="Payment account">
                            {Object.entries(paymentAccounts).map(([key, account]) => (
                              <button
                                type="button"
                                key={key}
                                aria-pressed={topUpRail === key}
                                className={
                                  topUpRail === key
                                    ? "mini-pay-rail is-selected"
                                    : "mini-pay-rail"
                                }
                                onClick={() =>
                                  setTopUpRail(key as "TELEBIRR" | "CBE_BIRR" | "M_PESA")
                                }
                              >
                                {topUpRail === key ? (
                                  <span className="mini-pay-rail-check" aria-hidden="true">
                                    <CheckCircle2 size={13} />
                                  </span>
                                ) : null}
                                <img
                                  src={account.image}
                                  alt=""
                                  style={{
                                    width: 40,
                                    height: 40,
                                    objectFit: account.imgStyle.objectFit,
                                    borderRadius: 9,
                                    background: "#fff",
                                  }}
                                />
                                <span className="mini-pay-rail-name">{account.label}</span>
                              </button>
                            ))}
                          </div>
                          <div className="mini-pay-account" aria-live="polite">
                            <div className="mini-pay-account-head">
                              <img
                                src={paymentAccounts[topUpRail].image}
                                alt=""
                                style={{
                                  width: 28,
                                  height: 28,
                                  objectFit: paymentAccounts[topUpRail].imgStyle.objectFit,
                                  borderRadius: 7,
                                  background: "#fff",
                                }}
                              />
                              <div className="mini-pay-account-text">
                                <span className="mini-pay-acct-kicker">
                                  Selected payment account
                                </span>
                                <strong>{paymentAccounts[topUpRail].label}</strong>
                              </div>
                            </div>
                            <div className="mini-pay-number-row">
                              <div>
                                <span className="mini-pay-acct-kicker">Account number</span>
                                <span className="mini-pay-number">
                                  {paymentAccounts[topUpRail].accountNumber}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="mini-pay-copy"
                                onClick={() =>
                                  void copyAccount(
                                    paymentAccounts[topUpRail].accountNumber,
                                    paymentAccounts[topUpRail].label,
                                  )
                                }
                              >
                                <Copy size={14} /> Copy
                              </button>
                            </div>
                            <div>
                              <span className="mini-pay-acct-kicker">Account details</span>
                              <strong className="mini-pay-acct-detail">
                                {paymentAccounts[topUpRail].accountName}
                              </strong>
                            </div>
                          </div>
                          <fieldset className="mini-pay-fields">
                            <legend>Enter the payment details</legend>
                            <label className="mini-pay-field" htmlFor="mini-topup-amount">
                              <span className="mini-pay-field-label">
                                Amount sent (ETB)
                                <span className="mini-pay-required" aria-hidden="true">*</span>
                              </span>
                              <span className="mini-pay-field-control has-prefix">
                                <span className="mini-pay-field-prefix" aria-hidden="true">ETB</span>
                                <input
                                  id="mini-topup-amount"
                                  value={topUpAmount}
                                  onChange={(event) =>
                                    setTopUpAmount(event.target.value)
                                  }
                                  inputMode="decimal"
                                  enterKeyHint="next"
                                  placeholder="0.00"
                                  required
                                  aria-describedby="mini-topup-amount-help"
                                />
                              </span>
                              <span className="mini-pay-field-hint" id="mini-topup-amount-help">
                                The exact amount that left your account.
                              </span>
                            </label>
                            <label className="mini-pay-field" htmlFor="mini-topup-reference">
                              <span className="mini-pay-field-label">
                                Transaction/reference number
                                <span className="mini-pay-required" aria-hidden="true">*</span>
                              </span>
                              <span className="mini-pay-field-control">
                                <input
                                  id="mini-topup-reference"
                                  value={topUpReference}
                                  onChange={(event) =>
                                    setTopUpReference(event.target.value)
                                  }
                                  placeholder={
                                    topUpRail === "CBE_BIRR"
                                      ? "e.g. FT26081..."
                                      : "e.g. TB-12345"
                                  }
                                  autoComplete="off"
                                  autoCorrect="off"
                                  spellCheck={false}
                                  enterKeyHint="next"
                                  required
                                  aria-describedby="mini-topup-reference-help"
                                />
                              </span>
                              <span className="mini-pay-field-hint" id="mini-topup-reference-help">
                                Find it on your receipt or the confirmation SMS.
                              </span>
                            </label>
                          </fieldset>
                          <div className="payment-grid">
                            {Object.entries(paymentAccounts).map(
                              ([key, account]) => (
                                <button
                                  className={
                                    topUpRail === key
                                      ? "payment-account selected"
                                      : "payment-account"
                                  }
                                  key={key}
                                  onClick={() =>
                                    setTopUpRail(key as "TELEBIRR" | "CBE_BIRR" | "M_PESA")
                                  }
                                >
                                  <img
                                    src={account.image}
                                    alt={account.label}
                                    style={account.imgStyle}
                                  />
                                  <div className="payment-account-text">
                                    <strong>{account.label}</strong>
                                    <span>{account.accountName}</span>
                                    <code>{account.accountNumber}</code>
                                  </div>
                                </button>
                              ),
                            )}
                          </div>
                          <label>
                            Amount sent (ETB)
                            <input
                              value={topUpAmount}
                              onChange={(event) =>
                                setTopUpAmount(event.target.value)
                              }
                              inputMode="decimal"
                              placeholder="e.g. 5000"
                            />
                          </label>
                          <label>
                            Transaction/reference number
                            <input
                              value={topUpReference}
                              onChange={(event) =>
                                setTopUpReference(event.target.value)
                              }
                              placeholder="e.g. TB-12345"
                            />
                          </label>
                          <div className="flex flex-col gap-1.5">
                            <FileUploader
                              compact
                              showCard={false}
                              showHeader={false}
                              maxFiles={1}
                              accept="image/*,.pdf"
                              label="Receipt image"
                              acceptedLabel="JPG, PNG, WebP or PDF · up to 10 MB"
                              dropSubtitle="Upload a clear photo or PDF of your transfer receipt"
                              maxSizeMB={10}
                              value={topUpReceipt}
                              onFileSelect={(file) => setTopUpReceipt(file)}
                              showFooter={false}
                              showEncryptionBadge={true}
                            />
                          </div>
                          <button
                            className="btn-primary"
                            style={{ marginTop: 16 }}
                            onClick={submitTopUp}
                            disabled={isLoading}
                          >
                            {isLoading ? "Submitting..." : "Submit for approval"}
                          </button>
                        </>
                      )}
                    </section>
                    <section className="panel">
                      <div className="panel-heading">
                        <h2>Recent top-ups</h2>
                      </div>
                      <div className="list-card" style={{ marginTop: 14 }}>
                        {topUpRequests.length === 0 ? (
                          <p className="empty-state">
                            No top-ups submitted yet.
                          </p>
                        ) : (
                          topUpRequests.map((request) => (
                            <div className="list-row" key={request.id} style={{ alignItems: "flex-start", padding: "10px 0", borderBottom: "1px solid var(--color-border)" }}>
                              <div style={{ flex: 1 }}>
                                <strong>
                                  ETB{" "}
                                  {(request.amountMinor / 100).toLocaleString()}
                                </strong>
                                <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: 2 }}>
                                  {request.provider === "TELEBIRR"
                                    ? "Telebirr"
                                    : request.provider === "CBE_BIRR"
                                      ? "CBE Bank"
                                      : "Safaricom M-Pesa"}{" "}
                                  · {request.referenceNumber}
                                </div>
                                {request.status === "CHECKOUT_PENDING" && (
                                  <div style={{ marginTop: 6 }}>
                                    <button
                                      type="button"
                                      className="btn-secondary"
                                      style={{ fontSize: "0.75rem", padding: "4px 8px" }}
                                      onClick={() => {
                                        setAttachingReceiptTopUpId(request.id);
                                        setAttachRefNumber(request.referenceNumber || "");
                                      }}
                                    >
                                      Attach receipt for verification
                                    </button>
                                  </div>
                                )}
                              </div>
                              <span className="status-pill">
                                {request.status.replace("_", " ")}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </section>
                  </div>
                </section>
              )}

              {activeTab === "kyc" && (
                <section className="platform-content">
                  <div className="platform-grid">
                    <section className="panel">
                      <div className="panel-heading">
                        <h2>Account Details</h2>
                      </div>
                      <div
                        style={{
                          padding: "12px 0",
                          borderBottom: "1px solid var(--color-border)",
                          marginBottom: 14,
                        }}
                      >
                        <p
                          style={{
                            margin: "0 0 4px 0",
                            fontSize: "0.85rem",
                            color: "var(--color-text-secondary)",
                          }}
                        >
                          Identifier
                        </p>
                        <strong>
                          {userProfile?.email?.endsWith("@yekis.local")
                            ? `Telegram Account (${telegram.unsafeUser?.username ? `@${telegram.unsafeUser.username}` : telegram.unsafeUser?.first_name || "Verified"})`
                            : userProfile?.phone ||
                              userProfile?.email ||
                              displayName}
                        </strong>
                        {userProfile?.ucid && (
                          <p
                            style={{
                              margin: "4px 0 0 0",
                              fontSize: "0.8rem",
                              color: "var(--color-text-secondary)",
                            }}
                          >
                            UCID: {userProfile.ucid}
                          </p>
                        )}
                      </div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 12,
                          marginBottom: 16,
                        }}
                      >
                        <div>
                          <p
                            style={{
                              margin: 0,
                              fontSize: "0.85rem",
                              color: "var(--color-text-secondary)",
                            }}
                          >
                            Current Workspace Role
                          </p>
                          <strong style={{ color: "var(--color-primary)" }}>
                            {formatRole(role)}
                          </strong>
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          <button
                            className="btn-secondary"
                            style={{ padding: "8px 12px", fontSize: "0.8rem", minHeight: 44 }}
                            onClick={() =>
                              handleSwitchRole(
                                role === "FREELANCER" ? "CLIENT" : "FREELANCER",
                              )
                            }
                          >
                            <RefreshCw size={12} style={{ marginRight: 4 }} />
                            Switch to{" "}
                            {role === "FREELANCER" ? "Client" : "Freelancer"}
                          </button>
                          <button
                            className="btn-secondary"
                            style={{
                              padding: "8px 12px",
                              minHeight: 44,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                            }}
                            onClick={handleSignOut}
                          >
                            <LogOut size={14} /> <span>Sign Out</span>
                          </button>
                        </div>
                      </div>
                    </section>

                    <section className="panel" aria-labelledby="mini-kyc-heading">
                      <div className="panel-heading">
                        <h2 id="mini-kyc-heading">Identity Verification</h2>
                      </div>
                      <p
                        style={{
                          marginBottom: 14,
                          color: "var(--text-secondary)",
                          fontSize: "0.85rem",
                        }}
                      >
                        Submit your Fayda ID details, ID photo, and a selfie holding it
                        for admin KYC review and withdrawal access.
                      </p>
                      <form
                        aria-labelledby="mini-kyc-heading"
                        noValidate
                        onSubmit={(event) => {
                          event.preventDefault();
                          void submitKyc();
                        }}
                      >
                        {kycError && (
                          <div
                            role="alert"
                            style={{
                              marginBottom: 12,
                              padding: "10px 12px",
                              borderRadius: 8,
                              border: "1px solid var(--color-error, #ef4444)",
                              color: "var(--color-error, #ef4444)",
                              fontSize: "0.85rem",
                              fontWeight: 600,
                            }}
                          >
                            {kycError}
                          </div>
                        )}
                        {kycSuccess && (
                          <div
                            role="status"
                            style={{
                              marginBottom: 12,
                              padding: "10px 12px",
                              borderRadius: 8,
                              border: "1px solid var(--color-primary, #22c55e)",
                              color: "var(--color-primary, #22c55e)",
                              fontSize: "0.85rem",
                              fontWeight: 600,
                            }}
                          >
                            {kycSuccess}
                          </div>
                        )}
                        <div className="mini-kyc-upload-grid" style={{ marginBottom: 12 }}>
                          <label htmlFor="mini-kyc-fullname">
                            Full name as shown on Fayda ID
                            <input
                              id="mini-kyc-fullname"
                              name="fullName"
                              type="text"
                              autoComplete="name"
                              required
                              value={kycFullName}
                              onChange={(event) => {
                                setKycFullName(event.target.value);
                                if (kycError) setKycError("");
                              }}
                              placeholder="As shown on your Fayda ID"
                            />
                          </label>
                          <label htmlFor="mini-kyc-dob">
                            Date of birth
                            <input
                              id="mini-kyc-dob"
                              name="dateOfBirth"
                              type="date"
                              autoComplete="bday"
                              max={new Date().toISOString().slice(0, 10)}
                              required
                              value={kycDateOfBirth}
                              onChange={(event) => {
                                setKycDateOfBirth(event.target.value);
                                if (kycError) setKycError("");
                              }}
                            />
                          </label>
                        </div>
                        <label htmlFor="mini-kyc-fin">
                          Fayda ID number
                          <input
                            id="mini-kyc-fin"
                            name="faydaIdNumber"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            required
                            value={faydaIdNumber}
                            onChange={(event) => {
                              setFaydaIdNumber(event.target.value);
                              if (kycError) setKycError("");
                            }}
                            placeholder="Enter your Fayda ID number"
                          />
                        </label>
                        <div className="mini-kyc-upload-grid">
                          <div className="flex flex-col gap-1.5">
                            <FileUploader
                              compact
                              showCard={false}
                              showHeader={false}
                              maxFiles={1}
                              accept="image/*"
                              label="Fayda ID photo"
                              acceptedLabel="JPG, PNG, WebP · up to 10 MB"
                              dropSubtitle="Make sure all four corners of the ID are visible"
                              maxSizeMB={10}
                              value={faydaIdPhoto}
                              onFileSelect={(file) => {
                                setFaydaIdPhoto(file);
                                if (kycError) setKycError("");
                              }}
                              showFooter={false}
                              showEncryptionBadge={false}
                            />
                          </div>
                          <div className="flex flex-col gap-1.5">
                            <FileUploader
                              compact
                              showCard={false}
                              showHeader={false}
                              maxFiles={1}
                              accept="image/*"
                              label="Selfie holding ID"
                              acceptedLabel="JPG, PNG, WebP · up to 10 MB"
                              dropSubtitle="Hold your Fayda ID clearly next to your face"
                              maxSizeMB={10}
                              value={selfieWithIdPhoto}
                              onFileSelect={(file) => {
                                setSelfieWithIdPhoto(file);
                                if (kycError) setKycError("");
                              }}
                              showFooter={false}
                              showEncryptionBadge={false}
                            />
                          </div>
                        </div>
                        <button
                          type="submit"
                          className="btn-primary"
                          style={{ marginTop: 14 }}
                          disabled={isLoading || kycStatus === "UNDER_REVIEW" || kycStatus === "APPROVED"}
                        >
                          {isLoading
                            ? "Submitting..."
                            : kycStatus === "APPROVED"
                              ? "Verified"
                              : kycStatus === "UNDER_REVIEW"
                                ? "Under review"
                                : "Submit for review"}
                        </button>
                      </form>
                    </section>

                    <section className="panel status-card">
                      <div>
                        <small>Verification status</small>
                        <strong>{kycStatus.replace("_", " ")}</strong>
                      </div>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          fontWeight: 700,
                          fontSize: "0.85rem",
                          color:
                            kycStatus === "APPROVED"
                              ? "var(--color-primary, #22c55e)"
                              : kycStatus === "UNDER_REVIEW"
                                ? "#f59e0b"
                                : "var(--color-text-secondary)",
                        }}
                      >
                        {kycStatus === "APPROVED" && <CheckCircle2 size={14} />}{" "}
                        {kycStatus.replace("_", " ")}
                      </span>
                    </section>
                  </div>
                </section>
              )}

              {activeTab === "disputes" && (
                <section className="platform-content">
                  <div className="panel">
                    <div className="panel-heading">
                      <h2>Dispute Resolution</h2>
                    </div>
                    <p
                      style={{
                        marginBottom: 14,
                        color: "var(--text-secondary)",
                        fontSize: "0.85rem",
                      }}
                    >
                      Milestones in dispute are reviewed by impartial Yekis
                      mediators using contract terms and timeline evidence.
                    </p>
                    <div className="contract-table" style={{ marginTop: 16 }}>
                      {milestones.filter((m) => m.escrowState === "DISPUTED")
                        .length === 0 ? (
                        <p className="empty-state">
                          No active disputes on your account.
                        </p>
                      ) : (
                        milestones
                          .filter((m) => m.escrowState === "DISPUTED")
                          .map((m) => (
                            <div className="table-row" key={m.id}>
                              <strong>{m.title}</strong>
                              <span>
                                ETB {(m.amountMinor / 100).toLocaleString()}
                              </span>
                              <span
                                className="status-pill"
                                style={{ color: "var(--color-error)" }}
                              >
                                Disputed
                              </span>
                            </div>
                          ))
                      )}
                    </div>
                  </div>
                </section>
              )}
            </>
          )
        )}
      </main>
      <nav className="platform-mobile-nav" aria-label="Main navigation">
        {navItems.map((item) => (
          <button
            key={item.tab}
            className={activeTab === item.tab ? "active" : ""}
            onClick={() => {
              setActiveTab(item.tab);
              setShowJobForm(false);
              setProposalModal((prev) => ({ ...prev, isOpen: false }));
            }}
          >
            <span>{item.icon}</span>
            <small>{item.label}</small>
          </button>
        ))}
      </nav>
    </div>
  );
}

export default App;
