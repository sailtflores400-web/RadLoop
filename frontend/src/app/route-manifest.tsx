import type { ComponentType, LazyExoticComponent } from "react";
import type {
  NavigationGroup,
  NavigationItem,
  RouteManifestGroup,
  RouteManifestPage,
  RouteMatch,
} from "./route-manifest.types";

import type { Session as CurrentUser } from "@/api/contracts";
import { IconDashboard, IconUser } from "@arco-design/web-react/icon";
import { lazy } from "react";
import { matchPath } from "react-router-dom";
import { clearChunkRetryMarker } from "@/app/error-recovery";

import { canAccess } from "./permissions";

export type {
  NavigationGroup,
  NavigationItem,
  RouteManifestGroup,
  RouteManifestPage,
  RouteManifestPublicPage,
  RouteManifestRedirect,
  RouteMatch,
} from "./route-manifest.types";

export function lazyNamed<T extends ComponentType>(
  loader: () => Promise<unknown>,
  exportName: string,
): LazyExoticComponent<T> {
  return lazy(async () => {
    const module = (await loader()) as Record<string, unknown>;
    clearChunkRetryMarker();
    const component = module[exportName];
    if (typeof component !== "function")
      throw new Error(`Route component export "${exportName}" was not found`);
    return { default: component as T };
  });
}

const DashboardPage = lazyNamed(
  () => import("@/pages/DashboardPage"),
  "DashboardPage",
);
const Tasks = lazyNamed(
  () => import("@/pages/SearchTablePage"),
  "SearchTablePage",
);
const Review = lazyNamed(() => import("@/pages/ReviewPage"), "ReviewPage");
const Admin = lazyNamed(() => import("@/pages/AdminPage"), "AdminHome");
const Profile = lazyNamed(() => import("@/pages/AdminPage"), "Account");
const staffRoles = ["doctor", "manager", "nurse", "admin"] as const;
export const routeGroups: readonly RouteManifestGroup[] = staffRoles.flatMap(
  (role): RouteManifestGroup[] => {
    const home = "/staff/" + role;
    const permission = { roles: [role] };
    const section: RouteManifestGroup = {
      kind: "group",
      key: "desk",
      permission,
      messageKey: role === "admin" ? "menu.system" : "menu.dashboard",
      icon: <IconDashboard />,
      children:
        role === "admin"
          ? [
              {
                kind: "page",
                path: "/staff/admin",
                component: Admin,
                messageKey: "menu.dashboard.monitor",
              },
            ]
          : [
              {
                kind: "page",
                path: `/staff/${role}`,
                component: DashboardPage,
                messageKey: "menu.dashboard.workplace",
              },
              {
                kind: "page",
                path: `${home}/tasks` as `/${string}`,
                component: Tasks,
                messageKey: "menu.list.searchTable",
              },
              {
                kind: "page",
                path: `${home}/review` as `/${string}`,
                component: Review,
                messageKey: "menu.profile.basic",
              },
            ],
    };
    return [
      section,
      {
        kind: "group",
        key: "profile",
        permission,
        messageKey: "menu.user",
        icon: <IconUser />,
        children: [
          {
            kind: "page",
            path: `/staff/${role}/account`,
            component: Profile,
            messageKey: "menu.user.info",
          },
        ],
      },
    ];
  },
);
const hiddenProtectedRoutes: RouteManifestPage[] = [];
/** Hidden pages with a `parent` join that menu page's group, so they share its permission and breadcrumb. */
export function createRouteMatches(
  groups: readonly RouteManifestGroup[],
  hiddenRoutes: readonly RouteManifestPage[],
): RouteMatch[] {
  return [
    ...groups.flatMap((group) =>
      group.children.map((route) => ({ group, route })),
    ),
    ...hiddenRoutes.map((route) => ({
      group: route.parent
        ? groups.find((group) =>
            group.children.some((child) => child.path === route.parent),
          )
        : undefined,
      route,
    })),
  ];
}

/** Exact paths win over parameterized ones, so `/users/new` is not swallowed by `/users/:id`. */
export function findRouteMatch(
  matches: readonly RouteMatch[],
  pathname: string,
): RouteMatch | undefined {
  return (
    matches.find((match) => match.route.path === pathname) ??
    matches.find((match) =>
      matchPath({ path: match.route.path, end: true }, pathname),
    )
  );
}

export const protectedRouteMatches: RouteMatch[] = createRouteMatches(
  routeGroups,
  hiddenProtectedRoutes,
);

export function getRouteMatch(pathname: string): RouteMatch | undefined {
  return findRouteMatch(protectedRouteMatches, pathname);
}

export function canAccessRoute(
  user: CurrentUser | null | undefined,
  match: RouteMatch,
): boolean {
  return (
    canAccess(user, match.group?.permission) &&
    canAccess(user, match.route.permission)
  );
}

export function toNestedRoutePath(path: string): string {
  return path === "/" ? "" : path.replace(/^\//, "");
}

function toNavigationItem(
  route: RouteManifestPage,
): NavigationItem | undefined {
  if (!route.messageKey) return undefined;
  return {
    key: route.path,
    messageKey: route.messageKey,
    permission: route.permission,
    breadcrumb: route.breadcrumb,
    parent: route.parent,
  };
}

function toNavigationGroup(
  group: RouteManifestGroup,
  children = group.children,
): NavigationGroup {
  return {
    key: group.key,
    messageKey: group.messageKey,
    icon: group.icon,
    permission: group.permission,
    children: children
      .filter((route) => route.menu !== false)
      .map(toNavigationItem)
      .filter((item): item is NavigationItem => Boolean(item)),
  };
}

export function getVisibleNavigationGroups(
  user: CurrentUser,
): NavigationGroup[] {
  return routeGroups
    .filter((group) => canAccess(user, group.permission))
    .map((group) => {
      const children = group.children.filter((route) =>
        canAccessRoute(user, { group, route }),
      );
      return toNavigationGroup(group, children);
    })
    .filter((group) => group.children.length > 0);
}

/** First menu page the user can open; undefined when no menu page is accessible. */
export function getDefaultLandingPath(user: CurrentUser): string | undefined {
  return getVisibleNavigationGroups(user)[0]?.children[0]?.key;
}

export function getNavigationGroup(
  pathname: string,
): NavigationGroup | undefined {
  const match = getRouteMatch(pathname);
  return match?.group ? toNavigationGroup(match.group) : undefined;
}

export function getNavigationItem(
  pathname: string,
): NavigationItem | undefined {
  const match = getRouteMatch(pathname);
  return match ? toNavigationItem(match.route) : undefined;
}
