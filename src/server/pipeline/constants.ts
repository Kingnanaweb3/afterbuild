export const STAGES = ["idea", "research", "planning", "building", "testing", "deploying", "launched"] as const;
export type Stage = (typeof STAGES)[number];
export const PLAN_STAGES: Stage[] = ["idea", "research", "planning"];
export const BUILD_STAGES: Stage[] = ["building", "testing", "deploying", "launched"];
export const AI_ROLES = ["research", "coding", "writing", "planning", "automation", "design", "other"] as const;
export const BLOCKER_TAGS = ["auth", "deploy", "payments", "scope", "data", "design", "motivation", "infra", "integration", "time", "other"] as const;
export const SOURCES = ["chatgpt", "claude", "github", "mcp"] as const;

export function stageIndex(s: string | null | undefined) {
  return s ? STAGES.indexOf(s as Stage) : -1;
}

/** Lowercase, alphanumerics only. "FX-Path App" and "fxpath" both cluster to "fxpath". */
export function projectKey(name: string) {
  return name.toLowerCase().replace(/\b(the|app|project)\b/g, "").replace(/[^a-z0-9]/g, "");
}

export function slugify(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "project";
}

export const DAY = 86_400_000;
