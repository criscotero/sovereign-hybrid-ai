/** Mirrors Firebase AI Logic InferenceMode values (web SDK strings). */
export type InferenceModeName = "only_on_device" | "prefer_on_device" | "only_in_cloud" | "prefer_in_cloud";
export type AiTask = "LOCAL_FACT_EXTRACTION" | "APPROVED_CLOUD_SYNTHESIS";

/** PREFER_* modes can silently cross the device boundary and are never used. */
export function requiredMode(task: AiTask): InferenceModeName {
  return task === "LOCAL_FACT_EXTRACTION" ? "only_on_device" : "only_in_cloud";
}
export function isAllowed(task: AiTask, mode: InferenceModeName): boolean {
  return mode === requiredMode(task);
}
