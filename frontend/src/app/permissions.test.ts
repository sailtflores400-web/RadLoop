import { describe, it, expect } from "vitest";
import {
  getVisibleNavigationGroups,
  getDefaultLandingPath,
} from "./route-manifest";
import { roles } from "@/api/contracts";
describe("Fastro role navigation", () => {
  for (const role of roles)
    it(role, () => {
      const session = { role, bound: false, label: "开发样例" };
      const paths = getVisibleNavigationGroups(session).flatMap((g) =>
        g.children.map((c) => c.key),
      );
      const base = "/staff/" + role;
      expect(paths).toEqual(
        role === "patient"
          ? []
          : role === "admin"
            ? [base, base + "/account"]
            : [base, base + "/tasks", base + "/review", base + "/account"],
      );
      expect(getDefaultLandingPath(session)).toBe(paths[0]);
    });
});
