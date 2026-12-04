/**
 * LandingPageV2.tsx
 *
 * New design built on the design/landing-v2 branch.
 * Drops in as a drop-in replacement for <LandingPage> — same props shape.
 * Uses Framer Motion for all animations. Completely isolated in .yk-v2 scope.
 * Does NOT modify any existing file.
 */
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
} from "react";
import {
  motion,
  AnimatePresence,
} from "framer-motion";
import {
  Briefcase,
  CheckCircle,
  Shield,
  ShieldCheck,
  ArrowUp,
  ArrowUpRight,
  Award,
  WalletCards,
} from "lucide-react";
import { LandingSupportChat } from "./components/LandingSupportChat";
import { HandWrittenTitle } from "./components/HandWrittenTitle";
import { ProximityPopTitle } from "./components/ProximityPopTitle";
import { useI18n } from "./i18n";
import { FooterV2 } from "./MarketingFooter";
import {
  ESCROW_STEP_ROWS_BY_LANG,
  EXPERTISE_CARD_SLOTS,
  LANDING_V2_EXTRA,
} from "./landingV2Copy";
import "./landing-v2.css";

/* ─────────────────────────────────────────────────
   Types
───────────────────────────────────────────────── */
type LandingPageV2Props = {
  onStart: (mode: "login" | "register") => void;
  onNavigate: (page: string) => void;
};

/* ─────────────────────────────────────────────────
   Constants
───────────────────────────────────────────────── */
const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/* ─────────────────────────────────────────────────
   Helpers
───────────────────────────────────────────────── */
const prefersReduced = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function useSectionVisible(
  ref: React.RefObject<HTMLElement | null>,
  rootMargin = "160px 0px",
  threshold = 0.01,
  once = false
) {
  const [visible, setVisible] = useState(() => (typeof window === "undefined" ? true : prefersReduced()));

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prefersReduced() || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            setVisible(true);
            if (once) io.disconnect();
          } else if (!once) {
            setVisible(false);
          }
        }
      },
      { rootMargin, threshold }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, rootMargin, threshold, once]);

  return visible;
}

/* ─────────────────────────────────────────────────
   Toast bus (isolated to V2)
───────────────────────────────────────────────── */
let toastSeq = 0;
const ToastBus = {
  subs: new Set<(item: { id: number; message: string }) => void>(),
  push(message: string) {
    const id = ++toastSeq;
    this.subs.forEach((fn) => fn({ id, message }));
  },
  subscribe(fn: (item: { id: number; message: string }) => void) {
    this.subs.add(fn);
    return () => { this.subs.delete(fn); };
  },
};

function Toasts() {
  const [items, setItems] = useState<{ id: number; message: string }[]>([]);
  useEffect(() => {
    const off = ToastBus.subscribe((item) => {
      setItems((prev) => [...prev.slice(-2), item]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((i) => i.id !== item.id));
      }, 2800);
    });
    return off;
  }, []);
  return (
    <div className="yk-v2-toast-stack" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <motion.div
            key={item.id}
            className="yk-v2-toast"
            initial={{ opacity: 0, y: 26, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.94 }}
            transition={{ type: "spring", stiffness: 420, damping: 30 }}
          >
            <span className="v2-toast-dot">
              <CheckCircle size={16} />
            </span>
            <span>{item.message}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/* ─────────────────────────────────────────────────
   Motion primitives
───────────────────────────────────────────────── */
function Reveal({
  children,
  dir = "up",
  delay = 0,
  className,
  amount = 0.1,
  style,
}: {
  children: React.ReactNode;
  dir?: "up" | "left" | "right" | "zoom";
  delay?: number;
  className?: string;
  amount?: number;
  style?: React.CSSProperties;
}) {
  const hidden =
    dir === "left"
      ? { opacity: 0, x: -28 }
      : dir === "right"
        ? { opacity: 0, x: 28 }
        : dir === "zoom"
          ? { opacity: 0, y: 18, scale: 0.96 }
          : { opacity: 0, y: 28 };
  return (
    <motion.div
      className={className}
      style={style}
      initial={hidden}
      whileInView={{ opacity: 1, x: 0, y: 0, scale: 1 }}
      viewport={{ once: true, amount }}
      transition={{ duration: 0.52, delay: Math.min(delay, 0.14), ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

/* Per-letter title with interactive proximity pop animation */
function SpringTitle({
  text,
  settled,
  className,
  stageRef,
}: {
  text: string;
  settled: boolean;
  className?: string;
  stageRef?: React.RefObject<HTMLElement | null>;
}) {
  return (
    <ProximityPopTitle
      text={text}
      settled={settled}
      className={className}
      stageRef={stageRef}
    />
  );
}


/* ─────────────────────────────────────────────────
   Hero Section — Floating Paths
   Pure-CSS animated SVG path field (36 curves × 2 mirrored
   layers on a seamless dash-offset loop), spring letter title
   with hover "pop", and a gentle pointer parallax.
───────────────────────────────────────────────── */

/* 36 sweeping curves per layer; `position` mirrors the second layer.
   One animation only: a seamless linear dash-offset drift (dash period
   equals pathLength), desynced with negative delays — continuous,
   unidirectional, no flicker, no snap. */
function FloatingPaths({ position }: { position: 1 | -1 }) {
  const paths = useMemo(
    () =>
      Array.from({ length: 18 }, (_, idx) => {
        const i = idx * 2;
        const a = 380 - i * 5 * position, b = 189 + i * 6;
        const c = 312 - i * 5 * position, e = 216 - i * 6;
        const f = 152 - i * 5 * position, g = 343 - i * 6;
        const h = 616 - i * 5 * position, k = 470 - i * 6;
        const m = 684 - i * 5 * position, n = 875 - i * 6;
        return {
          d: `M-${a} -${b} C-${a} -${b} -${c} ${e} ${f} ${g} C${h} ${k} ${m} ${n} ${m} ${n}`,
          w: (0.55 + i * 0.03).toFixed(2),
          o: Math.min(0.14 + i * 0.025, 0.85).toFixed(3),
          fd: `${5 + ((idx * 5) % 5)}s`,
          dl: `${-((idx * 7) % 11)}s`,
        };
      }),
    [position],
  );
  return (
    <div className={`v2-fp ${position === 1 ? "v2-fp-a" : "v2-fp-b"}`} aria-hidden="true">
      <svg viewBox="0 0 696 316" preserveAspectRatio="xMidYMid slice" fill="none">
        {paths.map((p, i) => (
          <path
            key={i}
            d={p.d}
            pathLength={1}
            stroke="currentColor"
            strokeWidth={p.w}
            strokeOpacity={p.o}
            strokeLinecap="round"
            style={{ "--fd": p.fd, "--dl": p.dl } as React.CSSProperties}
          />
        ))}
      </svg>
    </div>
  );
}

function HeroSection({ onStart }: { onStart?: (mode: "login" | "register") => void }) {
  const { t } = useI18n();
  const heroRef = useRef<HTMLElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [settled, setSettled] = useState(prefersReduced);
  const heroInView = useSectionVisible(heroRef, "180px 0px");

  useEffect(() => {
    if (settled) return;
    const timer = window.setTimeout(() => setSettled(true), 450);
    return () => window.clearTimeout(timer);
  }, [settled]);

  /* On-demand pointer parallax (zero idle CPU/GPU loop when not moving cursor) */
  useEffect(() => {
    if (prefersReduced()) return;
    const layer = layerRef.current;
    const inner = innerRef.current;
    if (!layer || !inner) return;
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (window.scrollY > window.innerHeight) return;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const tx = (e.clientX / window.innerWidth - 0.5) * 2;
        const ty = (e.clientY / window.innerHeight - 0.5) * 2;
        layer.style.transform = `translate3d(${(tx * 10).toFixed(1)}px,${(ty * 7).toFixed(1)}px,0)`;
        inner.style.transform = `translate3d(${(tx * -4).toFixed(1)}px,${(ty * -3).toFixed(1)}px,0)`;
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <section className={`v2-hero${heroInView ? " v2-inview" : ""}`} id="top" ref={heroRef}>
      <div className="v2-hero-backdrop" aria-hidden="true">
        {/* ambient glow orbs */}
        <div className="v2-fp-glow v2-fp-glow-one" />
        <div className="v2-fp-glow v2-fp-glow-two" />

        {/* floating path field */}
        <div className="v2-fp-layer" ref={layerRef}>
          <FloatingPaths position={1} />
          <FloatingPaths position={-1} />
        </div>
      </div>

      {/* hero content */}
      <div className="v2-hero-inner" ref={innerRef}>
        {/* Dynamic Spring Title */}
        <SpringTitle text={t.marketing.hero.title} settled={settled} stageRef={heroRef} />

        {/* Grounded Subheadline (Zero AI Slop) */}
        <p className="v2-hero-sub">
          {t.marketing.hero.subheadline ||
            "Hire verified Ethiopian developers, designers, and specialists with milestone escrow. Your funds stay locked safely until you review and approve the delivery."}
        </p>

        {/* Action Buttons */}
        <div className="v2-hero-actions">
          <button
            type="button"
            className="v2-btn v2-btn-primary"
            onClick={() => onStart?.("register")}
          >
            <span>{t.marketing.hero.ctaHire || "Post a Job"}</span>
            <ArrowUpRight size={17} aria-hidden="true" />
            <span className="v2-shine" />
          </button>
          <a href="#how-it-works" className="v2-btn v2-btn-secondary">
            <ShieldCheck size={17} aria-hidden="true" />
            <span>{t.marketing.trustRail.milestoneEscrow || "Milestone escrow"}</span>
          </a>
        </div>
      </div>
    </section>
  );
}

/* ─────────────────────────────────────────────────
   "PAY FOR RESULTS, NOT PROMISES." — scroll-driven section
   Sticky full-screen stage, 4 steps: Fund / Work / Approve / Protected
   LEFT  = bold topic word  → changes FIRST (line-mask reveal)
   RIGHT = details with big free-floating 3D icons → FOLLOWS with a delay
   ───────────────────────────────────────────────── */
function EscrowSvgDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        {/* FUND */}
        <symbol id="yk-i-wallet" viewBox="0 0 64 64">
          <circle cx="24" cy="14" r="8" fill="var(--i1)" />
          <circle cx="36" cy="11" r="8" fill="var(--i2)" />
          <rect x="6" y="16" width="52" height="38" rx="11" fill="var(--i2)" />
          <rect x="6" y="44" width="52" height="10" rx="5" fill="#000" opacity=".16" />
          <rect x="32" y="28" width="26" height="15" rx="7.5" fill="var(--i3)" />
          <circle cx="45" cy="35.5" r="3.6" fill="var(--i1)" />
          <ellipse cx="21" cy="24" rx="11" ry="4.5" fill="#fff" opacity=".3" />
        </symbol>
        {/* WORK */}
        <symbol id="yk-i-folder" viewBox="0 0 64 64">
          <path d="M8 20a6 6 0 0 1 6-6h11l6 6h19a6 6 0 0 1 6 6v5H8z" fill="var(--i3)" />
          <rect x="21" y="21" width="24" height="14" rx="2.5" fill="#fff" opacity=".88" />
          <rect x="25" y="25" width="16" height="2.4" rx="1.2" fill="var(--i3)" opacity=".55" />
          <rect x="25" y="29.5" width="11" height="2.4" rx="1.2" fill="var(--i3)" opacity=".55" />
          <path d="M8 29h48v17a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" fill="var(--i2)" />
          <path d="M8 46v0a6 6 0 0 0 6 6h32a6 6 0 0 0 6-6v-2H8z" fill="#000" opacity=".16" />
          <ellipse cx="22" cy="34" rx="12" ry="3.4" fill="#fff" opacity=".3" />
        </symbol>
        {/* APPROVE */}
        <symbol id="yk-i-bolt" viewBox="0 0 64 64">
          <path d="M38 9L18 39h12l-4 22 22-32H34z" fill="var(--i3)" />
          <path d="M34 5L14 35h12l-4 22 22-32H30z" fill="var(--i2)" />
          <path d="M34 5L14 35h6L40 8z" fill="#fff" opacity=".32" />
        </symbol>
        {/* PROTECTED */}
        <symbol id="yk-i-shield" viewBox="0 0 64 64">
          <path d="M32 5l21 7.5V28c0 13.5-9 21.5-21 27.5C20 49.5 11 41.5 11 28V12.5z" fill="var(--i2)" />
          <path d="M11 33c2.5 10.5 10 17 21 22.5 11-5.5 18.5-12 21-22.5-7 8.5-35 8.5-42 0z" fill="#000" opacity=".16" />
          <path d="M32 5l21 7.5v5.5L11 18v-5.5z" fill="#fff" opacity=".22" />
          <path d="M23 29.5l7 7 12-13" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" opacity=".95" />
        </symbol>
      </defs>
    </svg>
  );
}

const ESCROW_STEPS = [
  {
    n: "01",
    wordKey: "step1Title" as const,
    defaultWord: "Fund",
    wc: "#3f8ef0",
    iconId: "yk-i-wallet",
    i1: "#bcd9ff",
    i2: "#3f8ef0",
    i3: "#1d5fc0",
    rows: [
      {
        bold: "Balance locked in escrow",
        small: "Held safely — never sent until you approve",
        d: ".5s",
      },
      {
        bold: "Deposit · Telebirr 0911 ••• 421",
        small: "ETB 96,000 reserved for milestone 2 of 4",
        d: ".6s",
      },
      {
        bold: "Protection on",
        small: "Active from the second the deposit lands",
        d: ".7s",
      },
    ],
  },
  {
    n: "02",
    wordKey: "step2Title" as const,
    defaultWord: "Work",
    wc: "#a06bf5",
    iconId: "yk-i-folder",
    i1: "#e6d1ff",
    i2: "#a06bf5",
    i3: "#7a3fd0",
    rows: [
      {
        bold: "3 deliverables uploaded",
        small: "addis-cafe-menu.fig · launch-poster.pdf · amharic-copy.docx",
        d: ".5s",
      },
      {
        bold: "Review notes attached",
        small: "Context for every file, so feedback stays sharp",
        d: ".6s",
      },
      {
        bold: "48h review window",
        small: "Gentle reminders if a review goes quiet",
        d: ".7s",
      },
    ],
  },
  {
    n: "03",
    wordKey: "step3Title" as const,
    defaultWord: "Approve",
    wc: "#2fce77",
    iconId: "yk-i-bolt",
    i1: "#b9f6d0",
    i2: "#2fce77",
    i3: "#128a4d",
    rows: [
      {
        bold: "ETB 96,000 released to freelancer",
        small: "Example · one-tap payout to their Telebirr wallet",
        d: ".5s",
      },
      {
        bold: "Receipt issued automatically",
        small: "Telebirr receipt saved for both sides",
        d: ".6s",
      },
      {
        bold: "0-day wait",
        small: "No invoices, no chasing, no awkward emails",
        d: ".7s",
      },
    ],
  },
  {
    n: "04",
    wordKey: "step4Title" as const,
    defaultWord: "Protected",
    wc: "#f0b429",
    iconId: "yk-i-shield",
    i1: "#fdeaa8",
    i2: "#f0b429",
    i3: "#b4690e",
    rows: [
      {
        bold: "Yekis mediates with evidence",
        small: "Brief, versions and messages auto-collected",
        d: ".5s",
      },
      {
        bold: "Full audit trail",
        small: "Every revision and message, time-stamped",
        d: ".6s",
      },
      {
        bold: "Partial release only when fair",
        small: "Money moves exactly as the resolution says",
        d: ".7s",
      },
    ],
  },
];

function EscrowSection() {
  const { t, language } = useI18n();
  const extra = LANDING_V2_EXTRA[language] ?? LANDING_V2_EXTRA.en;
  const localizedRows = ESCROW_STEP_ROWS_BY_LANG[language] ?? ESCROW_STEP_ROWS_BY_LANG.en;
  const stageRef = useRef<HTMLElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const wordRefs = useRef<(HTMLElement | null)[]>([]);
  const panelRefs = useRef<(HTMLElement | null)[]>([]);
  const ghostRefs = useRef<(HTMLDivElement | null)[]>([]);
  const glowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const stageInView = useSectionVisible(stageRef, "180px 0px");

  const isCard =
    typeof window !== "undefined" &&
    typeof window.location?.search === "string" &&
    new URLSearchParams(window.location.search).has("card");

  /* Shrink each step word just enough to fit the column, so "Approve",
     "Protected" and their translations are never clipped by .mask. */
  useLayoutEffect(() => {
    const left = leftRef.current;
    if (!left) return;

    let alive = true;

    const fitWords = () => {
      if (!alive) return;
      left.querySelectorAll<HTMLElement>(".word").forEach((word) => {
        const mask = word.querySelector<HTMLElement>(".mask");
        const inner = word.querySelector<HTMLElement>(".mask-in");
        if (!mask || !inner) return;
        word.style.setProperty("--word-fit", "1");
        const available = mask.clientWidth;
        const natural = inner.scrollWidth;
        if (!available || !natural) return;
        const fit = natural > available ? (available / natural) * 0.98 : 1;
        word.style.setProperty("--word-fit", fit.toFixed(4));
      });
    };

    fitWords();
    const observer = new ResizeObserver(fitWords);
    observer.observe(left);
    document.fonts?.ready.then(fitWords).catch(() => {});

    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [t]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const words = wordRefs.current.filter(Boolean) as HTMLElement[];
    const panels = panelRefs.current.filter(Boolean) as HTMLElement[];
    const ghosts = ghostRefs.current.filter(Boolean) as HTMLElement[];
    const glows = glowRefs.current.filter(Boolean) as HTMLElement[];
    const N = words.length;
    if (N === 0) return;

    let current = -1;

    const apply = (step: number) => {
      if (step === current) return;
      current = step;
      const setPos = (el: HTMLElement, i: number) => {
        el.dataset.pos = i === step ? "active" : i < step ? "past" : "future";
      };
      words.forEach(setPos);
      panels.forEach(setPos);
      ghosts.forEach(setPos);
      glows.forEach((g, i) => g.classList.toggle("on", i === step));
    };

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      apply(0);
      return;
    }

    if (isCard) {
      let raf = 0;
      const LOOP_MS = 6000;
      const start = performance.now();
      const autoTick = (now: number) => {
        const tVal = ((now - start) % LOOP_MS) / LOOP_MS;
        const step = Math.min(N - 1, Math.floor(tVal * N));
        apply(step);
        raf = requestAnimationFrame(autoTick);
      };
      raf = requestAnimationFrame(autoTick);
      return () => cancelAnimationFrame(raf);
    }

    let stageTop = 0;
    let totalScrollable = 1;
    let raf = 0;

    const measure = () => {
      stageTop = stage.getBoundingClientRect().top + window.scrollY;
      totalScrollable = Math.max(1, stage.offsetHeight - window.innerHeight);
    };

    const updateFromScroll = () => {
      raf = 0;
      const passed = Math.min(Math.max(window.scrollY - stageTop, 0), totalScrollable);
      const p = passed / totalScrollable;
      apply(Math.min(N - 1, Math.floor(p * N + 1e-4)));
    };

    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(updateFromScroll);
    };

    const onResize = () => {
      measure();
      updateFromScroll();
    };

    measure();
    updateFromScroll();

    let ro: ResizeObserver | null = null;
    if ("ResizeObserver" in window) {
      ro = new ResizeObserver(onResize);
      ro.observe(stage);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      if (ro) ro.disconnect();
    };
  }, [isCard]);

  return (
    <>
      <EscrowSvgDefs />
      <section
        ref={stageRef}
        className={`stage${stageInView ? " v2-inview" : ""}`}
        id="how-it-works"
        aria-label={extra.escrowAria}
      >
        <div className="stage-pin" id="pin">
          <div className="stage-glows" aria-hidden="true">
            <div ref={(el) => { glowRefs.current[0] = el; }} className="glow g1 on" />
            <div ref={(el) => { glowRefs.current[1] = el; }} className="glow g2" />
            <div ref={(el) => { glowRefs.current[2] = el; }} className="glow g3" />
            <div ref={(el) => { glowRefs.current[3] = el; }} className="glow g4" />
          </div>

          <div className="cols">
            {/* LEFT : bold topic */}
            <div className="col-left" ref={leftRef}>
              {ESCROW_STEPS.map((s, i) => (
                <div
                  key={`ghost-${s.n}`}
                  ref={(el) => { ghostRefs.current[i] = el; }}
                  className="ghost"
                  data-pos={i === 0 ? "active" : "future"}
                >
                  {s.n}
                </div>
              ))}

              {ESCROW_STEPS.map((s, i) => {
                const word = t.marketing.escrow[s.wordKey] || s.defaultWord;
                return (
                  <article
                    key={`word-${s.n}`}
                    ref={(el) => { wordRefs.current[i] = el; }}
                    className="word"
                    data-pos={i === 0 ? "active" : "future"}
                    style={{ "--wc": s.wc } as React.CSSProperties}
                  >
                    <span className="mask">
                      <span className="mask-in">
                        {word}
                        <i className="dot" />
                      </span>
                    </span>
                  </article>
                );
              })}
            </div>

            {/* RIGHT : details with 3D icons */}
            <div className="col-right">
              {ESCROW_STEPS.map((s, i) => (
                <article
                  key={`panel-${s.n}`}
                  ref={(el) => { panelRefs.current[i] = el; }}
                  className="stage-panel"
                  data-pos={i === 0 ? "active" : "future"}
                  style={{
                    "--i1": s.i1,
                    "--i2": s.i2,
                    "--i3": s.i3,
                  } as React.CSSProperties}
                >
                  <div className="hero st" style={{ "--d": ".34s" } as React.CSSProperties}>
                    <span className="float">
                      <svg className="hero-icon" viewBox="0 0 64 64">
                        <use href={`#${s.iconId}`} />
                      </svg>
                    </span>
                  </div>
                                    <div className="stage-copy">
                  <div
                    style={{
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: "var(--v2-muted)",
                      marginBottom: 8,
                    }}
                  >
                    {extra.exampleLabel}
                  </div>
                  <ul className="rows">
                    {s.rows.map((r, ri) => {
                      const rowCopy = localizedRows[i]?.[ri] ?? r;
                      return (
                        <li
                          key={`row-${ri}`}
                          className="st"
                          style={{ "--d": r.d } as React.CSSProperties}
                        >
                          <div>
                            <b>{rowCopy.bold}</b>
                            <small>{rowCopy.small}</small>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

/* ─────────────────────────────────────────────────
   Fees
───────────────────────────────────────────────── */
function FeesSection() {
  const { language } = useI18n();
  const extra = LANDING_V2_EXTRA[language] ?? LANDING_V2_EXTRA.en;
  const feesRef = useRef<HTMLElement>(null);
  const feesInView = useSectionVisible(feesRef, "0px 0px", 0.15);

  return (
    <section
      id="fees"
      ref={feesRef}
      className={`v2-fees-section${feesInView ? " v2-inview" : ""}`}
    >
      <Reveal dir="zoom" amount={0.14}>
        <HandWrittenTitle
          eyebrow={extra.feesEyebrow}
          title={extra.feesTitle}
          subtitle={extra.feesSubtitle}
        />
      </Reveal>
    </section>
  );
}

/* ─────────────────────────────────────────────────
   Categories — 4 old-style cards entering from 4 directions
   in a single 2x2 grid + fast Let's Build outro below
   ───────────────────────────────────────────────── */
function CategoriesSection({ onStart }: { onStart: (m: "login" | "register") => void }) {
  const { t, language } = useI18n();
  const cats = t.marketing.categories;
  const extra = LANDING_V2_EXTRA[language] ?? LANDING_V2_EXTRA.en;

  const cards = useMemo(() => {
    const raw = [
      { className: cats.c1Class, title1: cats.c1Title1, title2: cats.c1Title2, tag: cats.c1Tag },
      { className: cats.c2Class, title1: cats.c2Title1, title2: cats.c2Title2, tag: cats.c2Tag },
      { className: cats.c3Class, title1: cats.c3Title1, title2: cats.c3Title2, tag: cats.c3Tag },
      { className: cats.c4Class, title1: cats.c4Title1, title2: cats.c4Title2, tag: cats.c4Tag },
      { className: cats.c5Class, title1: cats.c5Title1, title2: cats.c5Title2, tag: cats.c5Tag },
      { className: cats.c6Class, title1: cats.c6Title1, title2: cats.c6Title2, tag: cats.c6Tag },
    ];
    return EXPERTISE_CARD_SLOTS.map((slotMeta, idx) => ({
      ...slotMeta,
      kicker: raw[idx].className,
      title1: raw[idx].title1,
      title2: raw[idx].title2,
      tag: raw[idx].tag,
    }));
  }, [cats]);

  const rootRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const outroRef = useRef<HTMLElement>(null);
  const catInView = useSectionVisible(rootRef, "200px 0px");
  const [gridPending, setGridPending] = useState(false);
  const [gridInView, setGridInView] = useState(false);

  // Trigger staggered spring loading + living motion once the grid enters the viewport.
  // Keep cards opaque/static when reduced motion is preferred or IntersectionObserver is unavailable.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || typeof window === "undefined") return;

    const noReducedMotion =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: no-preference)").matches
        : true;

    if (!noReducedMotion || typeof IntersectionObserver === "undefined") {
      setGridInView(true);
      return;
    }

    const rect = grid.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.94 && rect.bottom > 0) {
      setGridInView(true);
      return;
    }

    setGridPending(true);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setGridInView(true);
            setGridPending(false);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.1, rootMargin: "0px 0px -32px 0px" }
    );
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);

  // Activate the "Let's Build" outro banner smoothly as it enters the viewport.
  useEffect(() => {
    const outro = outroRef.current;
    if (!outro) return;
    if (prefersReduced() || typeof IntersectionObserver === "undefined") {
      outro.classList.add("is-active");
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) outro.classList.add("is-active");
        }
      },
      { threshold: 0.15 }
    );
    observer.observe(outro);
    return () => observer.disconnect();
  }, []);

  const outroTitle = cats.outroTitle || "Let's Build";
  const outroWords = outroTitle.trim().split(/\s+/);

  return (
    <section
      ref={rootRef}
      className={`v2-section stk-root${catInView ? " v2-inview" : ""}`}
      id="categories"
      aria-labelledby="stk-section-title"
    >
      <div className="v2-container stk-section-head">
        <Reveal delay={0.04}>
          <h2 className="v2-sec-title" id="stk-section-title">
            {cats.title}
          </h2>
        </Reveal>
        <Reveal delay={0.1}>
          <p className="v2-sec-sub">{cats.subtitle}</p>
        </Reveal>
      </div>

      <div className="v2-container stk-stage-wrap">
        <div className="stk-backdrop" aria-hidden="true">
          <div className="stk-spotlight" />
          <div className="stk-grid-lines" />
        </div>
        <div
          ref={gridRef}
          className={`stk-grid${gridPending ? " is-pending" : ""}${gridInView ? " is-inview" : ""}`}
        >
          {cards.map((c, idx) => {
            const categoryName = c.kicker.includes("/")
              ? c.kicker.split("/").slice(1).join("/").trim()
              : c.kicker;
            const col = ((idx % 3) + 1) as 1 | 2 | 3;
            return (
              <div
                key={c.id}
                className={`stk-card-wrap stk-stagger-${col}`}
                style={{ "--stk-idx": idx } as React.CSSProperties}
              >
                <article
                  className={`stk-card stk-accent-${c.accent}`}
                  data-category={c.id}
                  data-slot={c.slot}
                >
                  <div className="stk-glow" aria-hidden="true" />
                  <div className="stk-shine" aria-hidden="true" />
                  <div className="stk-content">
                    <span className="stk-kicker">{c.kicker}</span>
                    <h3 className="stk-title">
                      <button
                        type="button"
                        className="stk-card-trigger"
                        aria-label={extra.browseCategoryAria(categoryName, c.title1, c.title2)}
                        onClick={() => onStart("register")}
                      >
                        <span>{c.title1} </span>
                        <span>{c.title2}</span>
                      </button>
                    </h3>
                    <div className="stk-divider" aria-hidden="true" />
                    <p className="stk-desc">{c.tag}</p>
                  </div>
                </article>
              </div>
            );
          })}
        </div>
      </div>

      <section
        id="stk-outro"
        className="stk-flat stk-outro"
        ref={outroRef}
        role="complementary"
        aria-label={extra.ctaAria}
      >
        <div className="stk-outro-ambient" aria-hidden="true" />

        <h2 className="stk-outro-title" aria-label={outroTitle}>
          {outroWords.map((word, wi) => (
            <span key={`${word}-${wi}`} className="stk-word-wrap" aria-hidden="true">
              <span
                className="stk-word"
                style={{ "--wi": wi, "--total": outroWords.length } as React.CSSProperties}
              >
                {word}
              </span>
              {wi < outroWords.length - 1 && <span className="stk-word-space">&nbsp;</span>}
            </span>
          ))}
        </h2>

        <div className="stk-load-bar" aria-hidden="true">
          <div className="stk-load-bar-fill" />
        </div>

        <p className="stk-outro-sub">{cats.outroSubtitle}</p>

        <div className="stk-cta-row">
          <button
            className="stk-outro-btn"
            type="button"
            onClick={() => onStart("register")}
          >
            {t.nav.getStarted}
          </button>
          <button
            className="stk-outro-ghost"
            type="button"
            onClick={() => onStart("login")}
          >
            {t.nav.signIn}
          </button>
        </div>
      </section>
    </section>
  );
}


/* ─────────────────────────────────────────────────
   About / Studio — editorial split layout
───────────────────────────────────────────────── */
function AboutSection({ onNavigate }: { onNavigate: (p: string) => void }) {
  const { t, language } = useI18n();
  const extra = LANDING_V2_EXTRA[language] ?? LANDING_V2_EXTRA.en;
  const aboutFeatures = [
    { n: "01", title: t.marketing.about.feature1Title, body: t.marketing.about.feature1Desc },
    { n: "02", title: t.marketing.about.feature2Title, body: t.marketing.about.feature2Desc },
    { n: "03", title: t.marketing.about.feature3Title, body: t.marketing.about.feature3Desc },
  ];

  return (
    <section className="v2-section v2-about" id="about" aria-labelledby="v2-about-title">
      <div className="v2-container">
        <Reveal amount={0.15}>
          <div className="v2-about-panel">
            {/* Left: copy + highlights */}
            <div className="v2-about-content">
              <span className="v2-about-eyebrow">{t.marketing.about.eyebrow}</span>

              <h2 className="v2-about-title" id="v2-about-title">
                {t.marketing.about.title1}
                <br />
                {t.marketing.about.title2}
              </h2>

              <p className="v2-about-intro">
                {t.marketing.about.intro}
              </p>

              <div className="v2-about-features">
                {aboutFeatures.map((feature) => (
                  <article className="v2-about-feature" key={feature.n}>
                    <span className="v2-about-feature-num" aria-hidden="true">{feature.n}</span>
                    <div>
                      <h3>{feature.title}</h3>
                      <p>{feature.body}</p>
                    </div>
                  </article>
                ))}
              </div>

              <button className="v2-btn v2-btn-primary v2-about-btn" onClick={() => onNavigate("about")}>
                <span className="v2-shine" />
                <span>{t.marketing.about.btn}</span>
                <ArrowUpRight size={16} className="v2-about-btn-arrow" />
              </button>
            </div>

            {/* Right: Lottie business handshake & escrow payment animation */}
            <div
              className="v2-about-visual"
              aria-label={extra.aboutVideoAria}
            >
              {/* No `poster` here on purpose. The only poster the build had
                  was a 2 MB animated GIF of the same clip the WebM already
                  plays in 37 KB. A `poster` is fetched eagerly, so every
                  visitor paid 2 MB on the landing page for a frame they never
                  saw once the video started. The GIF stays as the fallback
                  child below, which browsers that can play WebM never load,
                  and the visual box has a fixed min-height, so dropping the
                  poster moves no pixels. */}
              <video
                className="v2-about-lottie-video"
                autoPlay
                loop
                muted
                playsInline
                preload="metadata"
                aria-label={extra.aboutVideoAria}
              >
                <source src="/lottie/escrow-deal.webm" type="video/webm" />
                <img
                  src="/lottie/escrow-deal.gif"
                  alt={extra.aboutVideoAria}
                  loading="lazy"
                  decoding="async"
                  className="v2-about-lottie-fallback"
                />
              </video>
              <div className="v2-about-visual-bar">
                <span>{t.marketing.about.visualEscrow}</span>
                <span>{t.marketing.about.visualKyc}</span>
                <span>{t.marketing.about.visualMediation}</span>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ─────────────────────────────────────────────────
   Final CTA — pointer-tracked spotlight panel
───────────────────────────────────────────────── */
function FinalCTASection({ onStart }: { onStart: (m: "login" | "register") => void }) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLElement | null>(null);
  const ctaVisible = useSectionVisible(panelRef, "0px 0px", 0.14, true);
  const ctaInView = useSectionVisible(panelRef, "160px 0px");

  /* the spotlight gradient follows the pointer across the panel */
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    let raf = 0;
    let lastX = 0;
    let lastY = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const r = panel.getBoundingClientRect();
        if (!r.width || !r.height) return;
        panel.style.setProperty(
          "--mouse-x",
          `${((lastX - r.left) / r.width) * 100}%`,
        );
        panel.style.setProperty(
          "--mouse-y",
          `${((lastY - r.top) / r.height) * 100}%`,
        );
      });
    };
    const onLeave = () => {
      panel.style.setProperty("--mouse-x", "50%");
      panel.style.setProperty("--mouse-y", "0%");
    };
    panel.addEventListener("pointermove", onMove, { passive: true });
    panel.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      panel.removeEventListener("pointermove", onMove);
      panel.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <section
      className={`v2-outro-cta${ctaVisible ? " is-visible" : ""}${ctaInView ? " v2-inview" : ""}`}
      id="ready"
      ref={panelRef}
      aria-labelledby="ready-heading"
    >
      <span className="v2-outro-ambient" aria-hidden />
      <span className="v2-outro-light v2-outro-light-a" aria-hidden />
      <span className="v2-outro-light v2-outro-light-b" aria-hidden />
      <span className="v2-outro-noise" aria-hidden />

      <span className="v2-outro-float v2-outro-float-a" aria-hidden>
        <Shield />
      </span>
      <span className="v2-outro-float v2-outro-float-b" aria-hidden>
        <WalletCards />
      </span>

      <div className="v2-outro-cta-inner">
        <h2 id="ready-heading">{t.marketing.cta.title}</h2>
        <p>
          {t.marketing.cta.subtitle}
        </p>
        <div className="v2-outro-actions">
          <button
            className="v2-outro-btn v2-outro-btn-primary"
            onClick={() => onStart("register")}
          >
            <span className="v2-outro-shine" aria-hidden />
            <Briefcase />
            <span>{t.marketing.cta.postJob}</span>
          </button>
          <button
            className="v2-outro-btn v2-outro-btn-ghost"
            onClick={() => onStart("register")}
          >
            <Award />
            <span>{t.marketing.cta.findWork}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

/* ─────────────────────────────────────────────────
   Back to Top
───────────────────────────────────────────────── */
function BackToTop() {
  const { language } = useI18n();
  const extra = LANDING_V2_EXTRA[language] ?? LANDING_V2_EXTRA.en;
  const [show, setShow] = useState(false);
  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > 400);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <AnimatePresence>
      {show && (
        <motion.button
          className="yk-v2-to-top"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.9 }}
          onClick={() => window.scrollTo({ top: 0, behavior: prefersReduced() ? "auto" : "smooth" })}
          aria-label={extra.backToTopAria}
        >
          <ArrowUp size={20} />
        </motion.button>
      )}
    </AnimatePresence>
  );
}

/* ─────────────────────────────────────────────────
   Shared scroll-reactive ambient background layer
───────────────────────────────────────────────── */
function ScrollAmbientCanvas({
  canvasRef,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="v2-ambient-canvas" ref={canvasRef} aria-hidden="true">
      <span className="v2-ambient-orb v2-ambient-orb-1" />
      <span className="v2-ambient-orb v2-ambient-orb-2" />
      <span className="v2-ambient-orb v2-ambient-orb-3" />
      <span className="v2-ambient-wash" />
    </div>
  );
}

/* ─────────────────────────────────────────────────
   Root export
───────────────────────────────────────────────── */
export function LandingPageV2({ onStart, onNavigate }: LandingPageV2Props) {
  const ambientRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = ambientRef.current;
    if (!canvas) return;

    const setVars = (p: number) => {
      const clamped = Math.max(0, Math.min(1, p));
      const x1 = Math.sin(clamped * Math.PI * 2.2) * 14;
      const y1 = Math.cos(clamped * Math.PI * 1.6) * 10 - clamped * 10;
      const x2 = Math.cos(clamped * Math.PI * 1.8) * -15;
      const y2 = Math.sin(clamped * Math.PI * 2.0) * 11 + clamped * 8;
      const x3 = Math.sin(clamped * Math.PI * 2.6 + 1.1) * 12;
      const y3 = Math.cos(clamped * Math.PI * 2.1 + 0.6) * -9;
      const wy = clamped * 32 - 16;

      const em = 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(clamped * Math.PI * 1.7 - 0.3));
      const tl = 0.52 + 0.48 * (0.5 + 0.5 * Math.cos(clamped * Math.PI * 2.4));
      const vl = 0.36 + 0.54 * (0.5 + 0.5 * Math.sin(clamped * Math.PI * 3.0 + 0.8));

      canvas.style.setProperty("--amb-x1", `${x1.toFixed(2)}vw`);
      canvas.style.setProperty("--amb-y1", `${y1.toFixed(2)}vh`);
      canvas.style.setProperty("--amb-x2", `${x2.toFixed(2)}vw`);
      canvas.style.setProperty("--amb-y2", `${y2.toFixed(2)}vh`);
      canvas.style.setProperty("--amb-x3", `${x3.toFixed(2)}vw`);
      canvas.style.setProperty("--amb-y3", `${y3.toFixed(2)}vh`);
      canvas.style.setProperty("--amb-wy", `${wy.toFixed(2)}vh`);
      canvas.style.setProperty("--amb-em", em.toFixed(3));
      canvas.style.setProperty("--amb-tl", tl.toFixed(3));
      canvas.style.setProperty("--amb-vl", vl.toFixed(3));
    };

    if (prefersReduced()) {
      setVars(0.15);
      return;
    }

    let curP = 0;
    let targetP = 0;
    let maxScroll = 1;
    let raf = 0;

    const measureBounds = () => {
      maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      targetP = Math.max(0, Math.min(1, window.scrollY / maxScroll));
    };

    const tick = () => {
      raf = 0;
      const diff = targetP - curP;
      if (Math.abs(diff) < 0.0005) {
        curP = targetP;
        setVars(curP);
        return;
      }
      curP += diff * 0.1;
      setVars(curP);
      raf = requestAnimationFrame(tick);
    };

    const kick = () => {
      targetP = Math.max(0, Math.min(1, window.scrollY / maxScroll));
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const onResize = () => {
      measureBounds();
      if (!raf) raf = requestAnimationFrame(tick);
    };

    measureBounds();
    curP = targetP;
    setVars(curP);

    let ro: ResizeObserver | null = null;
    if ("ResizeObserver" in window) {
      ro = new ResizeObserver(onResize);
      ro.observe(document.documentElement);
    }
    window.addEventListener("scroll", kick, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (ro) ro.disconnect();
      window.removeEventListener("scroll", kick);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <div className="yk-v2">
      {/* Shared scroll-reactive background canvas */}
      <ScrollAmbientCanvas canvasRef={ambientRef} />

      {/* Hero */}
      <HeroSection onStart={onStart} />

      {/* Editorial Banner ("Make ideas visible.") */}
      <FeesSection />

      {/* How it works / Escrow */}
      <EscrowSection />

      {/* Categories */}
      <CategoriesSection onStart={onStart} />

      {/* About / Studio split */}
      <AboutSection onNavigate={onNavigate} />

      {/* Final CTA */}
      <FinalCTASection onStart={onStart} />

      {/* Footer */}
      <FooterV2 onNavigate={onNavigate} />

      {/* Utilities */}
      <BackToTop />
      <Toasts />

      {/* Floating guest support chat */}
      <LandingSupportChat />
    </div>
  );
}
