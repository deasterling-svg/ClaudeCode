import type { CustomRule, ParseResponse, Taxonomy, Task } from "./types";

async function check(res: Response) {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body.detail) msg = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return res;
}

export async function getTaxonomy(): Promise<Taxonomy> {
  return (await check(await fetch("/api/taxonomy"))).json();
}

export async function parseSchedule(file: File, rules: CustomRule[]): Promise<ParseResponse> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("custom_rules", JSON.stringify(rules));
  return (await check(await fetch("/api/parse", { method: "POST", body: fd }))).json();
}

export async function reclassify(tasks: Task[], rules: CustomRule[]) {
  const res = await fetch("/api/classify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tasks: tasks.map((t) => ({ uid: t.uid, name: t.name, activity_id: t.activity_id, wbs_path: t.wbs_path,
        duration_days: t.duration_days, milestone: t.milestone })),
      custom_rules: rules,
    }),
  });
  return (await check(res)).json() as Promise<{ results: Pick<Task, "uid" | "trades" | "primary_trade" | "confidence" | "match_reason" | "activity_type">[] }>;
}

export async function exportExcel(tasks: Task[], projectName: string, filterSummary: string) {
  const res = await check(await fetch("/api/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tasks, project_name: projectName, filter_summary: filterSummary }),
  }));
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  const name = /filename="([^"]+)"/.exec(cd)?.[1] || "filtered tasks.xlsx";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
