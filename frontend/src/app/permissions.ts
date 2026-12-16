import type { Session } from "@/api/contracts";
import type { PermissionRequirement } from "./permissions.types";
// Navigation only. Fastro decides record scope and actions.
export function canAccess(
  user: Session | null | undefined,
  requirement?: PermissionRequirement,
) {
  return !!user && (!requirement || requirement.roles.includes(user.role));
}
