"use client";

import type { SafetyIncident } from "@/lib/safety-data";

const STORAGE_KEY = "vanguard:incident-workflow-v1";
export const INCIDENT_WORKFLOW_EVENT = "vanguard:incident-workflow-change";

export interface IncidentWorkflowRecord {
  incidentId: number;
  status: SafetyIncident["status"];
  assignee: string;
  note: string;
  updatedAt: string;
}

export type IncidentWorkflowState = Record<string, IncidentWorkflowRecord>;

function isRecord(value: unknown): value is IncidentWorkflowRecord {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<IncidentWorkflowRecord>;
  return typeof item.incidentId === "number" &&
    (item.status === "Baru" || item.status === "Ditangani" || item.status === "Selesai") &&
    typeof item.assignee === "string" && typeof item.note === "string" && typeof item.updatedAt === "string";
}

export function loadIncidentWorkflow(): IncidentWorkflowState {
  if (typeof window === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, IncidentWorkflowRecord] => isRecord(entry[1])));
  } catch {
    return {};
  }
}

export function persistIncidentWorkflow(record: IncidentWorkflowRecord): void {
  const current = loadIncidentWorkflow();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, [record.incidentId]: record }));
  window.dispatchEvent(new Event(INCIDENT_WORKFLOW_EVENT));
}

export function applyIncidentWorkflow(
  incidents: SafetyIncident[],
  workflow: IncidentWorkflowState
): SafetyIncident[] {
  return incidents.map((incident) => {
    const record = workflow[incident.id];
    return record ? { ...incident, status: record.status } : incident;
  });
}
