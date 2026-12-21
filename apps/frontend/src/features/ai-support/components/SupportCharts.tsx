import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DailyMetric } from "../api/contracts";

export function ConversationTrendChart({ data }: { data: DailyMetric[] }) {
  return (
    <section className="ai-card p-5">
      <h2 className="text-base font-semibold">Conversation & Resolution Trends</h2>
      <p className="ai-muted mt-1 text-xs">
        Daily volume split between AI-resolved, human-resolved, and escalated cases.
      </p>
      <div className="mt-4 h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid stroke="var(--ai-border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tick={{ fill: "var(--ai-muted)", fontSize: 11 }}
              tickFormatter={(v: string) => v.slice(5)}
            />
            <YAxis tick={{ fill: "var(--ai-muted)", fontSize: 11 }} />
            <Tooltip
              contentStyle={{
                background: "var(--ai-surface)",
                border: "1px solid var(--ai-border)",
                borderRadius: 8,
                color: "var(--ai-text)",
              }}
            />
            <Legend />
            <Area
              type="monotone"
              dataKey="conversations"
              name="Total"
              stroke="var(--ai-info)"
              fill="var(--ai-info)"
              fillOpacity={0.12}
            />
            <Area
              type="monotone"
              dataKey="aiResolved"
              name="AI Resolved"
              stroke="var(--ai-primary)"
              fill="var(--ai-primary)"
              fillOpacity={0.2}
            />
            <Area
              type="monotone"
              dataKey="escalated"
              name="Escalated"
              stroke="var(--ai-warning)"
              fill="var(--ai-warning)"
              fillOpacity={0.15}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

export function ResolutionBreakdownChart({ data }: { data: DailyMetric[] }) {
  return (
    <section className="ai-card p-5">
      <h2 className="text-base font-semibold">AI vs Human Resolution</h2>
      <p className="ai-muted mt-1 text-xs">
        AI responses are not counted as resolved unless explicitly marked resolved.
      </p>
      <div className="mt-4 h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid stroke="var(--ai-border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tick={{ fill: "var(--ai-muted)", fontSize: 11 }}
              tickFormatter={(v: string) => v.slice(5)}
            />
            <YAxis tick={{ fill: "var(--ai-muted)", fontSize: 11 }} />
            <Tooltip
              contentStyle={{
                background: "var(--ai-surface)",
                border: "1px solid var(--ai-border)",
                borderRadius: 8,
                color: "var(--ai-text)",
              }}
            />
            <Legend />
            <Bar dataKey="aiResolved" name="AI Resolved" fill="var(--ai-primary)" radius={[4, 4, 0, 0]} />
            <Bar dataKey="humanResolved" name="Human Resolved" fill="var(--ai-info)" radius={[4, 4, 0, 0]} />
            <Bar dataKey="escalated" name="Escalated" fill="var(--ai-warning)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
