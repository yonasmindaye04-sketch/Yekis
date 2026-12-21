import { ShieldCheck } from "lucide-react";
import { PageHeader, StatusBadge } from "../components/Shared";
import { useSupport } from "../SupportProvider";

const GUARANTEES = [
  { label: "Direct JWT reads from localStorage", status: "Blocked", tone: "success" as const },
  { label: "Competing refresh-token handler", status: "Disabled", tone: "success" as const },
  { label: "Separate WebSocket connection", status: "Disabled", tone: "success" as const },
  { label: "Demo fallback on production errors", status: "Blocked", tone: "success" as const },
  { label: "AI response treated as resolved", status: "Blocked", tone: "success" as const },
];

export function SecurityPage() {
  const host = useSupport();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security"
        description="Runtime architecture guarantees and host-delegated authorization status."
      />

      <div className="ai-card divide-y" style={{ borderColor: "var(--ai-border)" }}>
        {GUARANTEES.map((item) => (
          <div key={item.label} className="flex items-center justify-between p-4 text-sm">
            <div className="flex items-center gap-3">
              <ShieldCheck className="ai-accent h-4 w-4" />
              <span>{item.label}</span>
            </div>
            <StatusBadge label={item.status} tone={item.tone} />
          </div>
        ))}
      </div>

      <section className="ai-card p-5 text-sm">
        <h2 className="font-semibold">Current Session Context</h2>
        <p className="ai-muted mt-2">
          Mode: <strong>{host.mode}</strong> · User: <strong>{host.user.name}</strong> ({host.user.role})
        </p>
      </section>
    </div>
  );
}
