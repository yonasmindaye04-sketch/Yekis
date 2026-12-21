import { PageHeader, StatusBadge } from "../components/Shared";
import { useSupport } from "../SupportProvider";

export function SettingsPage() {
  const host = useSupport();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Host theme preferences and connected service adapter status."
      />

      <div className="ai-card flex items-center justify-between p-5">
        <div>
          <h2 className="font-semibold">Appearance</h2>
          <p className="ai-muted text-sm">Current theme: {host.theme}</p>
        </div>
        <button type="button" onClick={host.toggleTheme} className="ai-control">
          Switch to {host.theme === "dark" ? "Light" : "Dark"} Mode
        </button>
      </div>

      <div className="ai-card flex items-center justify-between p-5">
        <div>
          <h2 className="font-semibold">Realtime Adapter</h2>
          <p className="ai-muted text-sm">
            {host.realtime
              ? host.realtime.connected()
                ? "Connected via existing RealtimeSocketManager"
                : "Disconnected — using visible-tab REST polling fallback (2s)"
              : "No realtime adapter supplied — using REST polling fallback"}
          </p>
        </div>
        <StatusBadge
          label={host.realtime?.connected() ? "Connected" : "Polling"}
          tone={host.realtime?.connected() ? "success" : "warning"}
        />
      </div>
    </div>
  );
}
