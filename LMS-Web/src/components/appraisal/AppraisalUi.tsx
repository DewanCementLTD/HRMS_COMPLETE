"use client";

import { initCap } from "@/lib/textCase";
import { useState } from "react";
import { Check, Clock, CornerUpLeft, FileText, Paperclip, Pencil, Plus, Trash2, Download, Lock, PenLine } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Pill, TextArea, Empty } from "@/components/training/TrainingUi";
import { printTablePdf, downloadTableCsv, type TableExport } from "@/lib/printTable";
import {
  STAGE_LABEL, ROLE_LABEL, GRADES, GRADE_MEANING, GRADE_POINTS, SHEET_RULES, SHOW_KPI, COMP_RATINGS, COMP_RATING_LABEL, scoreText, downloadFile,
  type Appraisal, type Stage, type Grade, type RowBody, type SheetRow, type ApprovalStep, type Attachment, type BellCurve,
  type CompRating, type CompetencyAssessment, type RowRemark,
} from "@/services/appraisalService";

// ── Stage ──
const STAGE_TONE: Record<Stage, "gray" | "blue" | "amber" | "green" | "red" | "indigo"> = {
  OBJ_SETTING: "gray", OBJ_REVIEW: "amber", OBJ_HOD2: "amber", MIDYEAR: "blue", MID_REVIEW: "amber", YEAREND: "blue", RPT: "amber", HOD1: "amber", HOD2: "amber",
  HR: "indigo", COMPLETED: "green", CANCELLED: "red",
};
export const StagePill = ({ stage }: { stage: Stage }) => <Pill tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage] ?? stage}</Pill>;

/** The DCL flow with the current step highlighted and the locks shown. */
export function StageTracker({ a }: { a: Appraisal }) {
  const raterName = (r: string) => (r === "RPT" ? a.rpt_name : r === "HOD1" ? a.hod1_name : r === "HOD2" ? a.hod2_name : null);
  const steps: { key: Stage; label: string; who?: string | null; lock?: string }[] = [
    { key: "OBJ_SETTING", label: "Objectives & competencies", who: a.emp_name },
    ...(a.obj_hod2
      ? [{ key: "OBJ_REVIEW" as Stage, label: "Objectives checked", who: a.obj_reviewer_name },
        { key: "OBJ_HOD2" as Stage, label: "Competencies rated", who: a.hod2_name, lock: "Objectives locked" }]
      : [{ key: "OBJ_REVIEW" as Stage, label: "Objectives approved & competencies rated", who: a.obj_reviewer_name, lock: "Objectives locked" }]),
    { key: "MIDYEAR", label: "Mid-year self review", who: a.emp_name },
    { key: "MID_REVIEW", label: "Mid-year sign-off", who: a.line_manager_name, lock: "Half-year locked" },
    { key: "YEAREND", label: "Year-end self review", who: a.emp_name },
    ...a.chain.map((r) => ({
      key: r as Stage, label: r === "HR" ? "HR review" : `Year-end rating (${ROLE_LABEL[r] ?? r})`, who: raterName(r),
      lock: r === "HR" ? "Rating locked" : undefined,
    })),
    { key: "COMPLETED", label: "Completed" },
  ];
  const cur = steps.findIndex((s) => s.key === a.stage);
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-[11px]">
      {steps.map((st, i) => {
        const done = a.stage === "COMPLETED" || (cur >= 0 && i < cur);
        const now = i === cur && a.stage !== "COMPLETED";
        return (
          <li key={st.key} className="flex items-center gap-1.5">
            {i > 0 && <span className="text-gray-300">→</span>}
            <span title={initCap(([st.who, done && st.lock].filter(Boolean).join(" · ") || undefined) ?? "")}
              className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium",
                done ? "text-emerald-700 bg-emerald-50" : now ? "text-amber-700 bg-amber-50 ring-1 ring-amber-200" : "text-gray-400 bg-gray-50")}>
              {done && st.lock ? <Lock className="h-3 w-3" /> : done ? <Check className="h-3 w-3" /> : now ? <Clock className="h-3 w-3" /> : null}
              {st.label}{st.who && !["OBJ_SETTING", "MIDYEAR", "YEAREND"].includes(st.key) ? `: ${st.who}` : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ── Grades ──
const GRADE_TONE: Record<string, string> = {
  "A+": "bg-emerald-600 text-white", A: "bg-emerald-100 text-emerald-800", B: "bg-blue-100 text-blue-800",
  C: "bg-amber-100 text-amber-800", D: "bg-red-100 text-red-700",
};
export const GradeBadge = ({ g, title }: { g: string | null | undefined; title?: string }) =>
  g ? <span title={title ?? GRADE_MEANING[g as Grade]} className={cn("inline-flex min-w-7 justify-center rounded-md px-1.5 py-0.5 text-xs font-bold", GRADE_TONE[g] ?? "bg-gray-100 text-gray-700")}>{g}</span>
    : <span className="text-gray-300">—</span>;

/** A+ … D buttons (clicking the chosen grade again clears it). */
export function GradePicker({ value, onChange, disabled }: { value: Grade | null; onChange: (g: Grade | null) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-1">
      {GRADES.map((g) => (
        <button key={g} type="button" disabled={disabled} title={initCap(`${g} = ${GRADE_MEANING[g]} (${GRADE_POINTS[g]} points)`)}
          onClick={() => onChange(value === g ? null : g)}
          className={cn("h-7 min-w-8 px-1.5 rounded-lg text-xs font-bold border transition",
            value === g ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-600 border-gray-200 hover:border-indigo-300",
            disabled && "opacity-50 cursor-not-allowed")}>
          {g}
        </button>
      ))}
    </div>
  );
}

// ── Competency self-assessment (HD / D / ND) ──
const COMP_TONE: Record<CompRating, string> = {
  HD: "bg-emerald-100 text-emerald-800", D: "bg-blue-100 text-blue-800", ND: "bg-amber-100 text-amber-800",
};
export const CompBadge = ({ r }: { r: CompRating | null | undefined }) =>
  r ? <span title={COMP_RATING_LABEL[r]} className={cn("inline-flex min-w-8 justify-center rounded-md px-1.5 py-0.5 text-xs font-bold", COMP_TONE[r])}>{r}</span>
    : <span className="text-gray-300">—</span>;

/** HD / D / ND buttons (clicking the chosen rating again clears it). */
export function CompPicker({ value, onChange, disabled }: { value: CompRating | null; onChange: (r: CompRating | null) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-1">
      {COMP_RATINGS.map((r) => (
        <button key={r} type="button" disabled={disabled} title={COMP_RATING_LABEL[r]}
          onClick={() => onChange(value === r ? null : r)}
          className={cn("h-7 min-w-9 px-1.5 rounded-lg text-xs font-bold border transition",
            value === r ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-600 border-gray-200 hover:border-indigo-300",
            disabled && "opacity-50 cursor-not-allowed")}>
          {r}
        </button>
      ))}
    </div>
  );
}

/** Rating guide of the competency form. */
export const CompGuide = () => (
  <div className="flex flex-wrap gap-3 text-[11px] text-gray-600">
    {COMP_RATINGS.map((r) => <span key={r} className="inline-flex items-center gap-1"><CompBadge r={r} />{COMP_RATING_LABEL[r]}</span>)}
  </div>
);

/** Key behaviours ("what it looks like"), one bullet per line. */
export const Behaviours = ({ text }: { text: string }) => {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  return <ul className="list-disc pl-4 text-[11px] text-gray-500 space-y-0.5">{lines.map((l) => <li key={l}>{l}</li>)}</ul>;
};

/**
 * The competency self-assessment, read-only. The HOD's rating column (and the
 * HOD comments) show once the HOD has rated — never to the employee before the
 * appraisal is completed (the API blanks them).
 */
export function CompetencyView({ c }: { c: CompetencyAssessment }) {
  if (!c.items.length) return <Empty>No competencies are set up for this company.</Empty>;
  const hod = c.items.some((x) => x.hod_rating);
  const text = (k: string, v: string) => (
    <div><p className="text-[11px] text-gray-500">{k}</p><p className="text-sm text-gray-800 whitespace-pre-wrap">{v || "—"}</p></div>
  );
  return (
    <div className="space-y-3">
      <CompGuide />
      <div className="overflow-x-auto rounded-xl border border-gray-100">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-[11px] capitalize">
            <tr><th className="px-2 py-2 text-left">S.No</th><th className="px-2 py-2 text-left">Competency</th><th className="px-2 py-2 text-left">Definition</th>
              <th className="px-2 py-2 text-left">Key behaviours</th><th className="px-2 py-2 text-left">Evidence / example (this year)</th>
              <th className="px-2 py-2 text-center">{hod ? "Employee rating" : "Rating"}</th>
              {hod && <th className="px-2 py-2 text-center">HOD rating</th>}
              {hod && <th className="px-2 py-2 text-left">HOD remarks</th>}</tr>
          </thead>
          <tbody className="divide-y divide-gray-50 align-top">
            {c.items.map((x, i) => (
              <tr key={x.competency_id}>
                <td className="px-2 py-2 text-gray-400">{i + 1}</td>
                <td className="px-2 py-2 font-medium text-gray-900 capitalize text-xs">{x.name}</td>
                <td className="px-2 py-2 text-xs text-gray-600">{x.definition}</td>
                <td className="px-2 py-2"><Behaviours text={x.behaviours} /></td>
                <td className="px-2 py-2 text-gray-700 whitespace-pre-wrap">{x.evidence || "—"}</td>
                <td className="px-2 py-2 text-center"><CompBadge r={x.rating} /></td>
                {hod && <td className="px-2 py-2 text-center"><CompBadge r={x.hod_rating} /></td>}
                {hod && <td className="px-2 py-2 text-xs text-gray-600 whitespace-pre-wrap">{x.hod_remarks || "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {text("Employee comments / self-reflection", c.comments)}
        {text("Technical trainings requested", c.tech_trainings)}
        {text("Soft skills / leadership trainings requested", c.soft_trainings)}
      </div>
      <p className="text-xs text-gray-500">{c.declared_at ? `Declared by the employee on ${c.declared_at}.` : "Not declared by the employee yet."}</p>
      {(c.hod_comments || c.hod_at) && (
        <div className="rounded-lg bg-gray-50 p-3">
          <p className="text-[11px] text-gray-500">Head of department (HOD) review{c.hod_name ? ` — ${c.hod_name}` : ""}{c.hod_at ? `, ${c.hod_at}` : ""}</p>
          <p className="text-sm text-gray-800 whitespace-pre-wrap">{c.hod_comments || "—"}</p>
        </div>
      )}
    </div>
  );
}

/** Mid-year review: the line manager's remark per accountability ("HOD remarks"). */
export function MidRemarksEditor({ a, value, onChange }: { a: Appraisal; value: Record<number, string>; onChange: (v: Record<number, string>) => void }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-gray-800">Your remarks per accountability <span className="text-xs font-normal text-gray-500">— suggestions / comments, saved when you sign or return</span></p>
      <div className="rounded-xl border border-gray-100 divide-y divide-gray-50">
        {a.rows.map((r, i) => (
          <div key={r.emp_goal_id} className="p-2.5 grid gap-2 md:grid-cols-[minmax(12rem,1fr)_1.4fr] md:items-center">
            <p className="text-sm text-gray-900"><span className="text-gray-400 mr-1">{i + 1}.</span>{r.task}</p>
            <input className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm" placeholder="HOD remarks (optional)" maxLength={1000}
              value={value[r.emp_goal_id] ?? r.mid_remarks ?? ""}
              onChange={(e) => onChange({ ...value, [r.emp_goal_id]: e.target.value })} />
          </div>
        ))}
      </div>
    </div>
  );
}
/** The remarks to send with the mid-year decision (edited ones, else what was saved). */
export const midRemarksBody = (a: Appraisal, value: Record<number, string>): RowRemark[] =>
  a.rows.map((r) => ({ emp_goal_id: r.emp_goal_id, remarks: value[r.emp_goal_id] ?? r.mid_remarks ?? "" }));

/** 1–5 buttons (promotion competencies). */
export function RatingPicker({ value, onChange, disabled }: { value: number | null; onChange: (v: number | null) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={disabled}
          onClick={() => onChange(value === n ? null : n)}
          className={cn("h-7 w-7 rounded-lg text-xs font-bold border transition",
            value === n ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-600 border-gray-200 hover:border-indigo-300",
            disabled && "opacity-50 cursor-not-allowed")}>
          {n}
        </button>
      ))}
    </div>
  );
}

/** Self total / agreed total / final grade (+ HR normalisation when internal). */
export function ScoreStrip({ a, internal }: { a: Appraisal; internal: boolean }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <Tile k={'Self Total "A"'} v={scoreText(a.self_score)} />
      <Tile k={'Agreed Total "A"'} v={scoreText(internal ? a.calc_score : a.final_score)} sub="out of 5.00" />
      {internal && <Tile k="HOD grade" v={<GradeBadge g={a.hod_grade} />} sub="before HR normalisation" />}
      <Tile k="Final grade" v={<GradeBadge g={a.final_rating} />}
        sub={internal && a.hr_adj_grade ? `HR normalised — ${a.hr_adj_reason ?? ""}` : a.final_rating ? GRADE_MEANING[a.final_rating as Grade] : undefined} />
    </div>
  );
}
function Tile({ k, v, sub }: { k: string; v: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2">
      <p className="text-[11px] text-gray-500">{k}</p>
      <div className="text-xl font-extrabold text-ink tabular-nums">{v}</div>
      {sub && <p className="text-[11px] text-gray-500 truncate" title={sub}>{sub}</p>}
    </div>
  );
}

/** Rating scale legend of the form. */
export const ScaleLegend = () => (
  <div className="flex flex-wrap gap-2 text-[11px] text-gray-600">
    {GRADES.map((g) => <span key={g} className="inline-flex items-center gap-1"><GradeBadge g={g} />{GRADE_MEANING[g]} = {GRADE_POINTS[g]}</span>)}
    <span className="text-gray-400">Score = weightage × points · total &quot;A&quot; out of 5.00</span>
  </div>
);

// ── Task sheet ──
const emptyRow = (w: number): RowBody => ({ accountability: "", task: "", kpi: "", success_criteria: "", interdependencies: "", weightage: w, due_date: null });

/** Header of the form: employee, line manager, period, dates. */
export function SheetHeader({ a }: { a: Appraisal }) {
  const cells: [string, React.ReactNode][] = [
    ["Employee name", a.emp_name], ["Employee ID", a.empno || a.empcode], ["Designation & department", `${a.desg_desc} · ${a.dept_name}`],
    ["Date of joining", a.join_date ?? "—"], ["Line manager / HOD / appraiser", a.line_manager_name ?? "HR"],
    ["Review period", `${a.cycle.period_from} → ${a.cycle.period_to}`],
    ["Mid-year review date", a.mid_locked_at ?? a.cycle.self_deadline ?? "—"], ["Year-end review date", a.completed_at ?? a.cycle.review_deadline ?? "—"],
  ];
  return (
    <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
      {cells.map(([k, v]) => (
        <div key={k} className="flex gap-2 border-b border-gray-50 py-1">
          <span className="w-48 shrink-0 text-gray-500">{k}</span><span className="text-gray-900 truncate">{v}</span>
        </div>
      ))}
    </div>
  );
}

/** Objectives editor (before the objectives are locked). */
export function ObjectivesEditor({ a, editable, onSave, onDelete }: {
  a: Appraisal; editable: boolean;
  onSave: (body: RowBody, id?: number) => Promise<unknown>; onDelete: (id: number) => Promise<unknown>;
}) {
  const [edit, setEdit] = useState<{ id?: number; body: RowBody } | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = a.weight_total;

  async function save() {
    if (!edit) return;
    setSaving(true);
    setErr(null);
    try {
      await onSave(edit.body, edit.id);
      setEdit(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setSaving(false);
    }
  }
  const w = edit?.body.weightage ?? 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold text-ink">{SHOW_KPI ? "Objectives & KPIs" : "Objectives"}</p>
        <span className="text-xs text-gray-400">Max {SHEET_RULES.maxRows} accountabilities · weightage {SHEET_RULES.minWeight}%–{SHEET_RULES.maxWeight}% each</span>
        <Pill tone={Math.abs(total - 100) < 0.01 ? "green" : "red"}>Total weightage {total}%</Pill>
        {editable && a.rows.length < SHEET_RULES.maxRows && <Button size="sm" variant="secondary" className="ml-auto"
          onClick={() => setEdit({ body: emptyRow(Math.min(SHEET_RULES.maxWeight, Math.max(SHEET_RULES.minWeight, 100 - total))) })}>
          <Plus className="h-4 w-4 mr-1" />Add accountability</Button>}
      </div>
      {a.weight_problems.length > 0 && a.rows.length > 0 && (
        <p className="text-xs text-red-600">{a.weight_problems.join(" · ")}</p>
      )}
      <SheetTable rows={a.rows} show={{ progress: false, self: false, agreed: false }}
        actions={editable ? (r) => (
          <>
            <button className="p-1 text-gray-400 hover:text-indigo-600" title="Edit" onClick={() => setEdit({
              id: r.emp_goal_id,
              body: { accountability: r.accountability, task: r.task, kpi: r.kpi, success_criteria: r.success_criteria, interdependencies: r.interdependencies, weightage: r.weightage, due_date: r.due_date },
            })}><Pencil className="h-4 w-4" /></button>
            <button className="p-1 text-gray-400 hover:text-red-600" title="Delete"
              onClick={() => { if (confirm("Delete this accountability?")) onDelete(r.emp_goal_id).catch((e) => alert(e.message)); }}>
              <Trash2 className="h-4 w-4" /></button>
          </>
        ) : undefined} />
      {edit && (
        <Modal size="lg" title={edit.id ? "Edit accountability" : "Add accountability"} onClose={() => setEdit(null)}
          footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
            <Button onClick={save} loading={saving} disabled={!edit.body.task.trim() || w < SHEET_RULES.minWeight || w > SHEET_RULES.maxWeight}>Save</Button></div>}>
          <div className="space-y-3">
            {err && <div className="p-2.5 rounded-lg bg-red-50 text-sm text-red-600">{err}</div>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Accountability (core area — keep broad)" value={edit.body.accountability ?? ""}
                onChange={(e) => setEdit({ ...edit, body: { ...edit.body, accountability: e.target.value } })} />
              <Input label={`Weightage (${SHEET_RULES.minWeight}%–${SHEET_RULES.maxWeight}%)`} type="number" min={SHEET_RULES.minWeight} max={SHEET_RULES.maxWeight}
                value={edit.body.weightage} onChange={(e) => setEdit({ ...edit, body: { ...edit.body, weightage: Number(e.target.value) } })} />
            </div>
            <TextArea label="Task for the year (start with an action verb)" rows={2} value={edit.body.task}
              onChange={(v) => setEdit({ ...edit, body: { ...edit.body, task: v } })} />
            <div className="grid gap-3 sm:grid-cols-2">
              {SHOW_KPI && <Input label="KPI (what is measured)" value={edit.body.kpi ?? ""} onChange={(e) => setEdit({ ...edit, body: { ...edit.body, kpi: e.target.value } })} />}
              <Input label="Success criteria (number / % / TAT — quantifiable + deadline)" value={edit.body.success_criteria ?? ""}
                onChange={(e) => setEdit({ ...edit, body: { ...edit.body, success_criteria: e.target.value } })} />
              <Input label="Interdependencies (who you work with)" value={edit.body.interdependencies ?? ""}
                onChange={(e) => setEdit({ ...edit, body: { ...edit.body, interdependencies: e.target.value } })} />
              <Input label="Deadline (optional)" type="date" value={edit.body.due_date ?? ""}
                onChange={(e) => setEdit({ ...edit, body: { ...edit.body, due_date: e.target.value || null } })} />
            </div>
            <p className="text-xs text-gray-500">The total weightage of all accountabilities must equal 100% before submission.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** The task sheet as a table (read-only cells; `actions` adds a column of buttons). */
export function SheetTable({ rows, show, actions }: {
  rows: SheetRow[]; show: { progress: boolean; self: boolean; agreed: boolean; yearend?: boolean };
  actions?: (r: SheetRow) => React.ReactNode;
}) {
  if (!rows.length) return <Empty>No accountabilities yet.</Empty>;
  const total = rows.reduce((t, r) => t + r.weightage, 0);
  const sumOf = (k: "self_score" | "score") => rows.some((r) => r[k] != null) ? rows.reduce((t, r) => t + (r[k] ?? 0), 0) : null;
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-100">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-gray-500 text-[11px] capitalize">
          <tr>
            <th className="px-2 py-2 text-left">No</th><th className="px-2 py-2 text-left">Accountability</th><th className="px-2 py-2 text-left">Task for the year</th>
            {SHOW_KPI && <th className="px-2 py-2 text-left">KPI</th>}<th className="px-2 py-2 text-left">Success criteria</th><th className="px-2 py-2 text-left">Interdependencies</th>
            {show.progress && <th className="px-2 py-2 text-left">Mid-year progress</th>}
            {show.yearend && <th className="px-2 py-2 text-left">Year-end progress</th>}
            <th className="px-2 py-2 text-right">Weightage</th>
            {show.progress && <th className="px-2 py-2 text-left">HOD remarks</th>}
            {show.self && <th className="px-2 py-2 text-center">Self rating</th>}
            {show.agreed && <><th className="px-2 py-2 text-center">Agreed with HOD</th><th className="px-2 py-2 text-right">Score</th></>}
            {actions && <th className="px-2 py-2" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50 align-top">
          {rows.map((r, i) => (
            <tr key={r.emp_goal_id}>
              <td className="px-2 py-2 text-gray-400">{i + 1}</td>
              <td className="px-2 py-2 text-gray-800">{r.accountability || "—"}
                {r.source !== "INDIVIDUAL" && <Pill className="ml-1" tone="indigo">{r.source === "CORPORATE" ? "Corporate" : "Dept"}</Pill>}</td>
              <td className="px-2 py-2 text-gray-900">{r.task}</td>
              {SHOW_KPI && <td className="px-2 py-2 text-gray-600">{r.kpi || "—"}</td>}
              <td className="px-2 py-2 text-gray-600">{r.success_criteria || "—"}{r.due_date ? <span className="block text-[11px] text-gray-400">by {r.due_date}</span> : null}</td>
              <td className="px-2 py-2 text-gray-600">{r.interdependencies || "—"}</td>
              {show.progress && <td className="px-2 py-2 text-gray-700 whitespace-pre-wrap">{r.midyear_progress || "—"}</td>}
              {show.yearend && <td className="px-2 py-2 text-gray-700 whitespace-pre-wrap">{r.yearend_progress || "—"}</td>}
              <td className="px-2 py-2 text-right tabular-nums">{r.weightage}%</td>
              {show.progress && <td className="px-2 py-2 text-gray-600 whitespace-pre-wrap">{r.mid_remarks || "—"}</td>}
              {show.self && <td className="px-2 py-2 text-center"><GradeBadge g={r.self_rating} /></td>}
              {show.agreed && <>
                <td className="px-2 py-2 text-center"><GradeBadge g={r.agreed_rating} />
                  {r.reviewer_remarks && <span className="block text-[11px] text-gray-500 mt-0.5" title="HOD Remarks At Year End">{r.reviewer_remarks}</span>}</td>
                <td className="px-2 py-2 text-right tabular-nums">{r.score == null ? "—" : r.score.toFixed(2)}</td>
              </>}
              {actions && <td className="px-2 py-2 text-right whitespace-nowrap">{actions(r)}</td>}
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-gray-50 text-sm font-semibold">
          <tr>
            <td className="px-2 py-2" colSpan={6 + (show.progress ? 1 : 0) + (show.yearend ? 1 : 0)}>TOTAL &quot;A&quot;</td>
            <td className={cn("px-2 py-2 text-right tabular-nums", Math.abs(total - 100) > 0.01 && "text-red-600")}>{total}%</td>
            {show.progress && <td />}
            {show.self && <td className="px-2 py-2 text-center tabular-nums">{scoreText(sumOf("self_score"))}</td>}
            {show.agreed && <><td /><td className="px-2 py-2 text-right tabular-nums">{scoreText(sumOf("score"))}</td></>}
            {actions && <td />}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ── Approval trail ──
const ACTION_TEXT: Record<string, string> = {
  SUBMIT: "submitted", APPROVE: "approved", RETURN: "returned", SIGN: "signed", FINALISE: "finalised", ACK: "acknowledged", CANCEL: "cancelled", REOPEN: "reopened",
};
export function Trail({ steps }: { steps: ApprovalStep[] }) {
  if (!steps.length) return <Empty>No actions yet.</Empty>;
  return (
    <ol className="space-y-2">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-3 text-sm">
          <span className={cn("mt-0.5 h-6 w-6 shrink-0 rounded-full flex items-center justify-center",
            s.action === "RETURN" ? "bg-amber-50 text-amber-600" : s.action === "CANCEL" ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-600")}>
            {s.action === "RETURN" ? <CornerUpLeft className="h-3.5 w-3.5" /> : s.action === "SIGN" || s.action === "ACK" ? <PenLine className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          </span>
          <div className="min-w-0">
            <p className="text-gray-900">
              <b>{s.actor_name || s.actor}</b> <span className="text-gray-500">({ROLE_LABEL[s.role] ?? s.role})</span>{" "}
              {ACTION_TEXT[s.action] ?? s.action.toLowerCase()}
              {s.next_stage && <span className="text-gray-500"> → {STAGE_LABEL[s.next_stage] ?? s.next_stage}</span>}
            </p>
            <p className="text-xs text-gray-400">{s.acted_at}{s.score != null ? ` · Total "A" ${s.score.toFixed(2)}` : ""}</p>
            {s.remarks && <p className="text-xs text-gray-600 mt-0.5 whitespace-pre-wrap">“{s.remarks}”</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ── Evidence files ──
export function EvidenceList({ files, pathOf, token, onDelete, onUpload }: {
  files: Attachment[]; pathOf: (attId: number) => string; token?: string;
  onDelete?: (attId: number) => Promise<unknown>; onUpload?: (f: File) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Paperclip className="h-4 w-4 text-gray-400" />
        <p className="font-semibold text-ink text-sm">Evidence</p>
        {onUpload && (
          <label className="ml-auto inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline cursor-pointer">
            <Plus className="h-4 w-4" />{busy ? "Uploading…" : "Attach file"}
            <input type="file" className="hidden" disabled={busy} accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.png,.jpg,.jpeg"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setBusy(true);
                try { await onUpload(f); } catch (er) { alert(er instanceof Error ? er.message : "Upload failed"); } finally { setBusy(false); }
              }} />
          </label>
        )}
      </div>
      {files.length === 0 ? <p className="text-xs text-gray-400">No files attached.</p> : (
        <ul className="space-y-1">
          {files.map((f) => (
            <li key={f.att_id} className="flex items-center gap-2 text-sm">
              <FileText className="h-4 w-4 text-gray-400 shrink-0" />
              <button className="text-indigo-600 hover:underline truncate text-left"
                onClick={() => downloadFile(pathOf(f.att_id), f.file_name, token).catch((e) => alert(e.message))}><span className="normal-case">{f.file_name}</span></button>
              <span className="text-xs text-gray-400 whitespace-nowrap">{f.uploaded_at}</span>
              <Download className="h-3.5 w-3.5 text-gray-300" />
              {onDelete && <button className="ml-auto p-1 text-gray-400 hover:text-red-600" title="Remove"
                onClick={() => { if (confirm("Remove this file?")) onDelete(f.att_id).catch((e) => alert(e.message)); }}>
                <Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Approve / return dialog ──
export function DecisionModal({ decision, onClose, onConfirm, approveText = "Approve", note, requireRemarks }: {
  decision: "approve" | "return"; onClose: () => void; onConfirm: (remarks: string) => Promise<unknown>; approveText?: string;
  note?: React.ReactNode; requireRemarks?: boolean;
}) {
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ret = decision === "return";
  async function go() {
    if ((ret || requireRemarks) && !remarks.trim()) { setErr("Please give a reason"); return; }
    setSaving(true);
    setErr(null);
    try {
      await onConfirm(remarks.trim());
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal size="sm" title={ret ? "Return for changes" : approveText} onClose={onClose}
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant={ret ? "danger" : "primary"} onClick={go} loading={saving}>{ret ? "Return" : approveText}</Button></div>}>
      <div className="space-y-3">
        {note}
        {err && <div className="p-2.5 rounded-lg bg-red-50 text-sm text-red-600">{err}</div>}
        <TextArea label={ret || requireRemarks ? "Reason / comments (required)" : "Comments (optional)"} value={remarks} onChange={setRemarks} />
      </div>
    </Modal>
  );
}

// ── Charts ──
/**
 * Bell curve: one bar per grade = actual share of employees; the gray tick
 * marks the company standard. The HODs' own grades (before HR normalisation)
 * and the remark are given in text, not by colour alone.
 */
export function BellCurveChart({ bc }: { bc: BellCurve }) {
  const max = Math.max(10, ...bc.bands.map((b) => Math.max(b.actual_pct, b.target_pct ?? 0)));
  return (
    <div className="space-y-2" role="img" aria-label="Grade distribution: actual share of employees per grade against the standard">
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-gray-500">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-indigo-500" />Actual %</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-0.5 bg-gray-500" />Standard %</span>
        <span className="ml-auto">{bc.total} graded{bc.average != null ? ` · average Total "A" ${bc.average.toFixed(2)}` : ""}</span>
      </div>
      {bc.bands.map((b) => (
        <div key={b.label} className="grid grid-cols-[3rem_1fr_9rem] items-center gap-2 text-xs group"
          title={initCap(`${b.label} ${b.description}: ${b.count} employees, ${b.actual_pct}% — standard ${b.target_pct ?? "—"}% (${b.standard_count ?? "—"}) · HODs gave ${b.hod_count}`)}>
          <GradeBadge g={b.label} />
          <div className="relative h-5 rounded bg-gray-50">
            <div className="absolute inset-y-0.5 left-0 rounded-r-[4px] bg-indigo-500 group-hover:bg-indigo-600 transition-colors"
              style={{ width: `${(b.actual_pct / max) * 100}%` }} />
            {b.target_pct != null && <div className="absolute -inset-y-0.5 w-0.5 bg-gray-500" style={{ left: `${(b.target_pct / max) * 100}%` }} />}
          </div>
          <span className={cn("tabular-nums text-right", b.remark === "ABOVE" ? "text-amber-700 font-semibold" : "text-gray-600")}>
            {b.actual_pct}% ({b.count}) <span className="text-gray-400">std {b.target_pct ?? "—"}%</span>
          </span>
        </div>
      ))}
      {bc.warnings.length > 0 && (
        <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-100 text-xs text-amber-800 space-y-0.5">
          <p className="font-semibold">▲ Above the standard distribution — consider normalising:</p>
          {bc.warnings.map((w) => <p key={w}>{w}</p>)}
        </div>
      )}
    </div>
  );
}

/** Total "A" per completed cycle, oldest → newest (one series, 0–5 axis). */
export function TrendChart({ points }: { points: { label: string; score: number | null; rating?: string }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = points.filter((p) => p.score != null) as { label: string; score: number; rating?: string }[];
  if (pts.length === 0) return <Empty>No completed appraisals yet.</Empty>;
  const W = 560, H = 180, L = 32, R = 12, T = 12, B = 28;
  const x = (i: number) => (pts.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (pts.length - 1));
  const y = (v: number) => T + ((5 - v) * (H - T - B)) / 5;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.score)}`).join(" ");
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Performance trend">
        {[1, 2, 3, 4, 5].map((g) => (
          <g key={g}>
            <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="currentColor" className="text-gray-100" />
            <text x={L - 6} y={y(g) + 3} textAnchor="end" className="fill-gray-400 text-[10px]">{g}</text>
          </g>
        ))}
        <path d={d} fill="none" stroke="currentColor" strokeWidth={2} className="text-indigo-500" />
        {pts.map((p, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <circle cx={x(i)} cy={y(p.score)} r={14} fill="transparent" />
            <circle cx={x(i)} cy={y(p.score)} r={hover === i ? 6 : 4.5} className="fill-indigo-500 stroke-white" strokeWidth={2} />
            <text x={x(i)} y={H - 8} textAnchor="middle" className="fill-gray-500 text-[10px]">{p.label.length > 16 ? `${p.label.slice(0, 15)}…` : p.label}</text>
          </g>
        ))}
      </svg>
      {hover != null && (
        <div className="absolute pointer-events-none rounded-lg bg-white shadow-lg border border-gray-100 px-2.5 py-1.5 text-xs"
          style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(pts[hover].score) / H) * 100}%`, transform: "translate(-50%, -120%)" }}>
          <p className="font-semibold text-ink">{pts[hover].label}</p>
          <p className="text-gray-600">Total &quot;A&quot; {pts[hover].score.toFixed(2)}{pts[hover].rating ? ` · grade ${pts[hover].rating}` : ""}</p>
        </div>
      )}
    </div>
  );
}

/** Drops the KPI column (index 3 of the task-sheet layout) while KPI fields are hidden. */
const noKpi = <T,>(cells: T[]): T[] => (SHOW_KPI ? cells : cells.filter((_, i) => i !== 3));

/** The task sheet in the layout of the DCL form — shared by the PDF print and the CSV download. */
function taskSheetTable(a: Appraisal, companyName?: string, internal = false): TableExport {
  const done = a.stage === "COMPLETED" || internal;
  return {
    companyName,
    title: `Employee task setting & performance appraisal — ${a.cycle.name}`,
    meta: `${a.emp_name} (${a.empno || a.empcode}) · ${a.desg_desc} · ${a.dept_name} · joined ${a.join_date ?? "—"} · appraiser ${a.line_manager_name ?? "HR"} · `
      + `period ${a.cycle.period_from} to ${a.cycle.period_to}${done && a.final_rating ? ` · final grade ${a.final_rating}` : ""}`,
    landscape: true,
    columns: noKpi(["No", "Accountability", "Task for the year", "KPI", "Success criteria", "Interdependencies", "Mid-year progress", "Year-end progress",
      { header: "Weightage", align: "right" }, { header: "Self rating", align: "center" }, "HOD remarks",
      { header: "Agreed with HOD", align: "center" }, { header: "Score", align: "right" }]),
    rows: [
      ...a.rows.map((r, i) => noKpi([i + 1, r.accountability, r.task, r.kpi, r.success_criteria, r.interdependencies, r.midyear_progress, r.yearend_progress,
        `${r.weightage}%`, r.self_rating ?? "", [r.mid_remarks, done ? r.reviewer_remarks : ""].filter(Boolean).join(" / "),
        done ? r.agreed_rating ?? "" : "", done && r.score != null ? r.score.toFixed(2) : ""])),
      noKpi(["", "", "", "", "", "", "", 'TOTAL "A"', `${a.weight_total}%`, scoreText(a.self_score), "", "", done ? scoreText(internal ? a.calc_score : a.final_score) : ""]),
    ],
  };
}

/** Print the task sheet in the layout of the DCL form (browser print → PDF). */
export function printTaskSheet(a: Appraisal, companyName?: string, internal = false) {
  printTablePdf(taskSheetTable(a, companyName, internal));
}

/** Download the task sheet as CSV (same columns as the print). */
export function csvTaskSheet(a: Appraisal, companyName?: string, internal = false) {
  downloadTableCsv(taskSheetTable(a, companyName, internal), `Task_Sheet_${a.empno || a.empcode}_${a.cycle.name}`);
}

/** The competency self-assessment in the layout of the DCL form. */
function competencyTable(a: Appraisal, companyName?: string): TableExport {
  const c = a.competency;
  const hod = c.items.some((x) => x.hod_rating);
  const note = (k: string, v: string) => ["", k, v || "—", "", "", "", ...(hod ? ["", ""] : [])];
  return {
    companyName,
    title: `Competency self-assessment — ${a.cycle.name}`,
    meta: `${a.emp_name} (${a.empno || a.empcode}) · ${a.desg_desc} · ${a.dept_name} · HOD ${(a.obj_hod2 ? a.hod2_name : a.obj_reviewer_name) ?? "HR"} · `
      + `review period ${a.cycle.period_from} to ${a.cycle.period_to} · date of assessment ${c.declared_at ?? "—"} · `
      + COMP_RATINGS.map((r) => `${r} = ${COMP_RATING_LABEL[r]}`).join(", "),
    landscape: true,
    columns: ["S.No", "Competency", "Definition", "Key behaviours (what it looks like)", "Your evidence / example (this year)",
      { header: hod ? "Employee rating" : "Rating", align: "center" },
      ...(hod ? [{ header: "HOD rating", align: "center" as const }, "HOD remarks"] : [])],
    rows: [
      ...c.items.map((x, i) => [i + 1, x.name, x.definition, x.behaviours.split("\n").filter(Boolean).join(" · "), x.evidence, x.rating ?? "",
        ...(hod ? [x.hod_rating ?? "", x.hod_remarks] : [])]),
      note("Employee comments / self-reflection", c.comments),
      note("Technical trainings requested", c.tech_trainings),
      note("Soft skills / leadership trainings requested", c.soft_trainings),
      note("Employee declaration", c.declared_at ? `Declared by ${a.emp_name} on ${c.declared_at}` : "Not declared yet"),
      note("HOD comments", [c.hod_comments, c.hod_name, c.hod_at].filter(Boolean).join(" — ")),
    ],
  };
}

/** Print the competency self-assessment in the layout of the DCL form. */
export function printCompetencyForm(a: Appraisal, companyName?: string) {
  printTablePdf(competencyTable(a, companyName));
}

/** Download the competency self-assessment as CSV. */
export function csvCompetencyForm(a: Appraisal, companyName?: string) {
  downloadTableCsv(competencyTable(a, companyName), `Competency_${a.empno || a.empcode}_${a.cycle.name}`);
}
