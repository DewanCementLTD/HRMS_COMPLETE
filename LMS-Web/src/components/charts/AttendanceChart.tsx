"use client";

import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LabelList,
} from "recharts";
import { AttendanceSummary } from "@/models/attendance";

interface AttendanceChartProps {
  summary: AttendanceSummary;
}

export function AttendanceChart({ summary }: AttendanceChartProps) {
  const data = [
    { name: "Present", value: summary.present, fill: "var(--chart-green, #10b981)" },
    { name: "Absent", value: summary.absent_days, fill: "var(--chart-red, #ef4444)" },
    { name: "Incomplete", value: summary.incomplete, fill: "var(--chart-blue, #2563eb)" },
  ];

  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barSize={44} margin={{ top: 20, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid, #eef2f7)" vertical={false} />
          <XAxis dataKey="name" tick={{ fontSize: 12, fill: "var(--chart-axis, #64748b)" }} axisLine={{ stroke: "var(--chart-grid, #e6ebf3)" }} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: "var(--chart-axis, #94a3b8)" }} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip
            contentStyle={{
              borderRadius: "12px",
              border: "1px solid var(--chart-grid, #e6ebf3)",
              boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
            }}
          />
          <Bar dataKey="value" radius={[6, 6, 0, 0]}>
            <LabelList dataKey="value" position="top" style={{ fontSize: 12, fontWeight: 700, fill: "var(--chart-ink, #0f1e46)" }} />
            {data.map((entry, index) => (
              <Cell key={index} fill={entry.fill} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
