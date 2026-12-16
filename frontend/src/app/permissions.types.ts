import type { Session } from "@/api/contracts";
export type PermissionRequirement = { roles: Session["role"][] };
