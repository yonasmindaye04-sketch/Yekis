import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  RadialBar,
  RadialBarChart,
} from "recharts";
export const chartColors = {
  accent: "var(--ac-primary)",
  info: "var(--st-info)",
  warning: "var(--st-warning)",
  danger: "var(--st-danger)",
  success: "var(--st-success)",
  purple: "var(--st-purple)",
  neutral: "var(--st-neutral)",
};

export const toneHex = {
  accent: "#31c07d",
  info: "#55a8f5",
  warning: "#e0a33a",
  danger: "#ef5f5f",
  success: "#31c07d",
  purple: "#a586f5",
  neutral: "#6b7d90",
};

const axisStyle = {
  fontSize: 11,
  fill: "var(--tx-tertiary)",
};

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-overlay)] px-2.5 py-2 shadow-[var(--sh-pop)]">
      {label !== undefined && (
        <p className="mb-1 text-[11px] font-medium text-[var(--tx-tertiary)]">{label}</p>
      )}
      {payload.map((p: any) => (
        <div key={p.dataKey ?? p.name} className="flex items-center gap-2 text-[12px]">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: p.color || p.fill }}
          />
          <span className="text-[var(--tx-secondary)]">{p.name}</span>
          <span className="ml-auto font-semibold tabular-nums text-[var(--tx-primary)]">
            {typeof p.value === "number" ? p.value.toLocaleString() : p.value}
          </span>
        </div>
      ))}
    </div>
  );
}

export function TrendArea({
  data,
  keys,
  height = 220,
  stacked = false,
}: {
  data: any[];
  keys: { key: string; name: string; color: string }[];
  height?: number;
  stacked?: boolean;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
        <defs>
          {keys.map((k) => (
            <linearGradient key={k.key} id={`grad-${k.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={k.color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={k.color} stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke="var(--bd-subtle)" vertical={false} />
        <XAxis
          dataKey="d"
          tick={axisStyle}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={16}
        />
        <YAxis tick={axisStyle} tickLine={false} axisLine={false} width={44} />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--bd-strong)" }} />
        {keys.map((k) => (
          <Area
            key={k.key}
            type="monotone"
            dataKey={k.key}
            name={k.name}
            stackId={stacked ? "1" : undefined}
            stroke={k.color}
            strokeWidth={2}
            fill={`url(#grad-${k.key})`}
            activeDot={{ r: 3.5, strokeWidth: 2, stroke: "var(--bg-surface)" }}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function TrendLine({
  data,
  keys,
  height = 200,
  yDomain,
}: {
  data: any[];
  keys: { key: string; name: string; color: string }[];
  height?: number;
  yDomain?: [number | string, number | string];
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
        <CartesianGrid stroke="var(--bd-subtle)" vertical={false} />
        <XAxis
          dataKey="d"
          tick={axisStyle}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={16}
        />
        <YAxis
          tick={axisStyle}
          tickLine={false}
          axisLine={false}
          width={44}
          domain={yDomain}
        />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--bd-strong)" }} />
        {keys.map((k) => (
          <Line
            key={k.key}
            type="monotone"
            dataKey={k.key}
            name={k.name}
            stroke={k.color}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3.5, strokeWidth: 2, stroke: "var(--bg-surface)" }}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function StackedBars({
  data,
  keys,
  height = 240,
  layout = "horizontal",
}: {
  data: any[];
  keys: { key: string; name: string; color: string }[];
  height?: number;
  layout?: "horizontal" | "vertical";
}) {
  const horizontal = layout === "horizontal";
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={data}
        layout={horizontal ? "horizontal" : "vertical"}
        margin={
          horizontal
            ? { top: 6, right: 6, left: 4, bottom: 0 }
            : { top: 4, right: 12, left: 8, bottom: 0 }
        }
        barCategoryGap={horizontal ? "22%" : "18%"}
      >
        <CartesianGrid stroke="var(--bd-subtle)" vertical={!horizontal} horizontal={horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tick={axisStyle} tickLine={false} axisLine={false} />
            <YAxis
              type="category"
              dataKey="name"
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              width={116}
            />
          </>
        ) : (
          <>
            <XAxis
              type="category"
              dataKey="name"
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              interval={0}
            />
            <YAxis type="number" tick={axisStyle} tickLine={false} axisLine={false} width={40} />
          </>
        )}
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--bd-subtle)" }} />
        {keys.map((k) => (
          <Bar
            key={k.key}
            dataKey={k.key}
            name={k.name}
            stackId="a"
            fill={k.color}
            radius={horizontal ? [0, 3, 3, 0] : [3, 3, 0, 0]}
            maxBarSize={22}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function GroupedBars({
  data,
  keys,
  height = 240,
  layout = "vertical",
  yDomain,
}: {
  data: any[];
  keys: { key: string; name: string; color: string }[];
  height?: number;
  layout?: "vertical" | "horizontal";
  yDomain?: [number | string, number | string];
}) {
  const horizontal = layout === "horizontal";
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={data}
        layout={horizontal ? "horizontal" : "vertical"}
        margin={
          horizontal
            ? { top: 4, right: 16, left: 4, bottom: 0 }
            : { top: 4, right: 8, left: -12, bottom: 0 }
        }
        barGap={2}
        barCategoryGap="26%"
      >
        <CartesianGrid stroke="var(--bd-subtle)" vertical={!horizontal} horizontal={horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tick={axisStyle} tickLine={false} axisLine={false} />
            <YAxis
              type="category"
              dataKey="name"
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              width={92}
            />
          </>
        ) : (
          <>
            <XAxis
              dataKey="name"
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              interval={0}
            />
            <YAxis
              type="number"
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              width={40}
              domain={yDomain}
            />
          </>
        )}
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--bd-subtle)" }} />
        {keys.map((k) => (
          <Bar
            key={k.key}
            dataKey={k.key}
            name={k.name}
            fill={k.color}
            radius={[3, 3, 0, 0]}
            maxBarSize={18}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function DonutChart({
  data,
  height = 200,
  totalLabel,
  totalSub,
}: {
  data: { name: string; value: number; tone: keyof typeof toneHex }[];
  height?: number;
  totalLabel?: string;
  totalSub?: string;
}) {
  const sum = data.reduce((a, b) => a + b.value, 0);
  return (
    <div className="relative" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius="62%"
            outerRadius="92%"
            paddingAngle={2}
            stroke="none"
          >
            {data.map((d) => (
              <Cell key={d.name} fill={toneHex[d.tone]} />
            ))}
          </Pie>
          <Tooltip
            content={({ active, payload }: any) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload;
              return (
                <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-overlay)] px-2.5 py-1.5 shadow-[var(--sh-pop)]">
                  <p className="text-[11px] text-[var(--tx-tertiary)]">{d.name}</p>
                  <p className="text-[13px] font-semibold tabular-nums text-[var(--tx-primary)]">
                    {d.value.toLocaleString()}{" "}
                    <span className="text-[11px] font-normal text-[var(--tx-tertiary)]">
                      ({((d.value / sum) * 100).toFixed(1)}%)
                    </span>
                  </p>
                </div>
              );
            }}
          />
        </PieChart>
      </ResponsiveContainer>
      {(totalLabel || totalSub) && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--tx-primary)]">
            {totalLabel}
          </span>
          {totalSub && (
            <span className="mt-0.5 text-[11px] text-[var(--tx-tertiary)]">{totalSub}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function RadialMeter({
  value,
  label,
  color = "var(--ac-primary)",
  size = 120,
}: {
  value: number;
  label?: string;
  color?: string;
  size?: number;
}) {
  const data = [{ name: "v", value: Math.min(100, value) }];
  return (
    <div className="relative" style={{ height: size, width: size }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadialBarChart
          innerRadius="72%"
          outerRadius="100%"
          data={data}
          startAngle={90}
          endAngle={-270}
        >
          <RadialBar
            dataKey="value"
            cornerRadius={6}
            fill={color}
            background={{ fill: "var(--bd-subtle)" }}
          />
        </RadialBarChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[18px] font-semibold tabular-nums text-[var(--tx-primary)]">
          {value}%
        </span>
        {label && (
          <span className="text-[10.5px] text-[var(--tx-tertiary)]">{label}</span>
        )}
      </div>
    </div>
  );
}

export function MiniSparkline({
  data,
  dataKey,
  color = "var(--ac-primary)",
  height = 32,
}: {
  data: any[];
  dataKey: string;
  color?: string;
  height?: number;
}) {
  const points = useMemo(
    () =>
      data
        .map((d) => (typeof d === "number" ? d : Number(d?.[dataKey])))
        .filter((n) => Number.isFinite(n)),
    [data, dataKey],
  );
  if (points.length < 2) return <div style={{ height }} />;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 100;
  const h = 28;
  const path = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - ((p - min) / span) * (h - 4) - 2;
      return `${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
  const areaPath = `${path} L${w},${h} L0,${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={height} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={`spark-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.3" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#spark-${dataKey})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
