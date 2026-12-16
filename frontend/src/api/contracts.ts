import type { components } from "./schema";
type Schema = components["schemas"];
export type Plan = Schema["Visible"];
export type Change = Schema["Change"];
export type Command = (
  id: number,
  version: number,
  action: Change["action"],
  target?: number,
) => void;
export type Write =
  | { path: "auth/login"; body: URLSearchParams }
  | { path: "rad/bind"; body: Schema["Proof"] }
  | { path: "rad/otp"; body: Schema["Phone"] }
  | { path: "rad/phone"; body: Schema["Login"] }
  | { path: "auth/logout"; body: Record<string, never> }
  | { path: `rad/plans/${number}`; body: Change };

// Local view contracts until these Fastro endpoints have explicit response schemas.
export const roles = [
  "patient",
  "doctor",
  "manager",
  "nurse",
  "admin",
] as const;
export type Session = {
  role: (typeof roles)[number];
  label: string;
  bound: boolean;
};
export type Row = {
  id: number;
  version: number;
  period: string;
  code: string;
  source_ok: boolean;
  state: string;
  task: number | null;
  owner: number | null;
  nominee: number | null;
  recipient: number | null;
  appointment: string | null;
  target: string;
  responsible: string | null;
};
export type Staff = {
  uid: number;
  items: Row[];
  nurses: { uid: number; alias: string }[];
};
export type DocRef = { id: number; revision: number; ref: string };
