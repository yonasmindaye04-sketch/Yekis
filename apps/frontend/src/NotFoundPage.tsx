import { useI18n } from "./i18n";
import "./marketing.css";

type NotFoundPageProps = {
  onNavigate: (page: string) => void;
  onStart: (mode: "login" | "register") => void;
};

export function NotFoundPage({ onNavigate, onStart }: NotFoundPageProps) {
  const { t } = useI18n();

  return (
    <div
      className="marketing-page"
      style={{
        justifyContent: "center",
        alignItems: "center",
        textAlign: "center",
        padding: "96px 0 48px",
      }}
    >
      <div className="marketing-container">
        <h1
          style={{
            fontSize: "clamp(64px, 20vw, 120px)",
            color: "var(--color-primary)",
            margin: 0,
            lineHeight: 1.05,
          }}
        >
          404
        </h1>
        <h2 style={{ marginBottom: "32px" }}>
          {t.marketing["404"].subtitle}
        </h2>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "12px",
            justifyContent: "center",
          }}
        >
          <button className="btn-primary" onClick={() => onNavigate("home")}>
            {t.marketing["404"].homeLink}
          </button>
          <button className="btn-secondary" onClick={() => onStart("register")}>
            {t.marketing["404"].jobsLink}
          </button>
          <button className="btn-secondary" onClick={() => onStart("register")}>
            {t.marketing.cta.findWork}
          </button>
        </div>
      </div>
    </div>
  );
}
