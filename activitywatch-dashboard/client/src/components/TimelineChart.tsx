import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TimelinePoint } from "../lib/types";
import { useTheme } from "../lib/theme";

// Active minutes per hour of the day.
export function TimelineChart({ data }: { data: TimelinePoint[] }) {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const chartData = data.map((d) => ({ hour: `${String(d.hour).padStart(2, "0")}:00`, minutes: Math.round(d.seconds / 60) }));
  const axisColor = dark ? "#98a2b3" : "#667085";

  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="active" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#465fff" stopOpacity={0.7} />
            <stop offset="100%" stopColor="#465fff" stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <XAxis dataKey="hour" tick={{ fill: axisColor, fontSize: 11 }} interval={2} axisLine={false} tickLine={false} />
        <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
        <Tooltip
          contentStyle={{
            background: dark ? "#101828" : "#ffffff",
            border: `1px solid ${dark ? "#1d2939" : "#e4e7ec"}`,
            borderRadius: 10,
            color: dark ? "#f0f2f5" : "#101828",
          }}
          formatter={(value) => [`${value} min`, "Active"]}
        />
        <Area type="monotone" dataKey="minutes" stroke="#465fff" strokeWidth={2} fill="url(#active)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
