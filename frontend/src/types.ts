export interface Task {
  uid: number;
  name: string;
  activity_id: string;
  wbs_path: string[];
  duration_days: number | null;
  start: string | null;
  finish: string | null;
  start_actual: boolean;
  finish_actual: boolean;
  milestone: boolean;
  percent_complete: number | null;
  source_ref: string;
  trades: string[];
  primary_trade: string | null;
  confidence: "high" | "medium" | "low" | "none";
  match_reason: string;
  activity_type: string;
  overridden?: boolean;
}

export interface ParseResponse {
  file_name: string;
  project_name: string;
  source_format: string;
  pages: number | null;
  warnings: string[];
  timing_ms: { parse: number; classify: number };
  tasks: Task[];
}

export interface Trade {
  id: string;
  label: string;
  group: string;
  csi: string;
}

export interface Taxonomy {
  trades: Trade[];
  activity_types: string[];
}

export interface CustomRule {
  phrase: string;
  trade: string;
}

export type Status = "Not started" | "In progress" | "Complete";

export const statusOf = (t: Task): Status =>
  t.finish_actual ? "Complete" : t.start_actual ? "In progress" : "Not started";
