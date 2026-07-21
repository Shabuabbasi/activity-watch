import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TimelinePoint } from "../lib/types";

// Active minutes per hour of the day.
export function TimelineChart({ data }: { data: TimelinePoint[] }) {
  const chartData = data.map((d) => ({ hour: `${String(d.hour).padStart(2, "0")}:00`, minutes: Math.round(d.seconds / 60) }));
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="active" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6366f1" stopOpacity={0.7} />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <XAxis dataKey="hour" tick={{ fill: "#8a93ab", fontSize: 11 }} interval={2} axisLine={false} tickLine={false} />
        <YAxis tick={{ fill: "#8a93ab", fontSize: 11 }} axisLine={false} tickLine={false} />
        <Tooltip
          contentStyle={{ background: "#141b30", border: "1px solid #26314f", borderRadius: 10, color: "#e8ecf5" }}
          formatter={(value) => [`${value} min`, "Active"]}
        />
        <Area type="monotone" dataKey="minutes" stroke="#6366f1" strokeWidth={2} fill="url(#active)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
