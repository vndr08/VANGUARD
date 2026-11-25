"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

export type WorkspaceRole = "operator" | "dispatcher" | "admin";
export type WorkspacePermission =
  | "task:create"
  | "task:transition"
  | "incident:manage"
  | "geofence:manage"
  | "settings:manage";

export const WORKSPACE_ROLE_EVENT = "vanguard:workspace-role-change";
const STORAGE_KEY = "vanguard:workspace-role-v1";

export const WORKSPACE_ROLE_META: Record<WorkspaceRole, { label: string; description: string }> = {
  operator: { label: "Operator", description: "Pantau armada dan bukti operasi" },
  dispatcher: { label: "Dispatcher", description: "Kelola tugas dan penanganan insiden" },
  admin: { label: "Administrator", description: "Kelola seluruh konfigurasi workspace" },
};

const PERMISSIONS: Record<WorkspaceRole, ReadonlySet<WorkspacePermission>> = {
  operator: new Set<WorkspacePermission>(),
  dispatcher: new Set<WorkspacePermission>(["task:create", "task:transition", "incident:manage"]),
  admin: new Set<WorkspacePermission>([
    "task:create",
    "task:transition",
    "incident:manage",
    "geofence:manage",
    "settings:manage",
  ]),
};

function isWorkspaceRole(value: string | null): value is WorkspaceRole {
  return value === "operator" || value === "dispatcher" || value === "admin";
}

export function loadWorkspaceRole(): WorkspaceRole {
  if (typeof window === "undefined") return "dispatcher";
  const stored = window.localStorage.getItem(STORAGE_KEY);
  return isWorkspaceRole(stored) ? stored : "dispatcher";
}

export function persistWorkspaceRole(role: WorkspaceRole): void {
  window.localStorage.setItem(STORAGE_KEY, role);
  window.dispatchEvent(new CustomEvent(WORKSPACE_ROLE_EVENT, { detail: role }));
}

export function useAccessControl() {
  const [role, setRoleState] = useState<WorkspaceRole>("dispatcher");

  useEffect(() => {
    const sync = () => setRoleState(loadWorkspaceRole());
    sync();
    window.addEventListener(WORKSPACE_ROLE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WORKSPACE_ROLE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setRole = useCallback((nextRole: WorkspaceRole) => {
    persistWorkspaceRole(nextRole);
    setRoleState(nextRole);
  }, []);

  const can = useCallback(
    (permission: WorkspacePermission) => PERMISSIONS[role].has(permission),
    [role]
  );

  return useMemo(() => ({ role, roleMeta: WORKSPACE_ROLE_META[role], setRole, can }), [role, setRole, can]);
}
