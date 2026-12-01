export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any) {
    super(message);
  }
}

const token = () => {
  try {
    return sessionStorage.getItem("sc_token");
  } catch {
    return null;
  }
};

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  const t = token();
  if (t) headers.authorization = `Bearer ${t}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(path, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  const type = res.headers.get("content-type") ?? "";
  const body = type.includes("json") ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(typeof body === "object" && body?.error ? body.error : `Request failed (${res.status})`, res.status, body);
  return body as T;
}

export async function download(path: string, filename: string) {
  const t = token();
  const res = await fetch(path, { headers: t ? { authorization: `Bearer ${t}` } : {} });
  if (!res.ok) throw new Error("Download failed");
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export const LABELS: Record<string, string> = {
  published_observation: "Published observation",
  derived_calculation: "Derived calculation",
  scenario_assumption: "Scenario assumption",
  simulation_output: "Simulation output",
};

export const FORMAT_NAMES: Record<string, string> = {
  ai_audit: "AI audit",
  decision_sprint: "Decision sprint",
  evidence_triage: "Evidence triage",
  twin_region: "Twin region comparison",
};
