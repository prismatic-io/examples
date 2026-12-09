import path from "path";

// Customers and connections are written next to the integration backups, as plain
// files. restoreData() only walks subdirectories of backups/, so these files do not
// interfere with it.
export const backupDirectory = path.join(
  import.meta.dirname,
  "..",
  "..",
  "backups"
);
export const customersFile = path.join(backupDirectory, "customers.json");
export const connectionsFile = path.join(backupDirectory, "connections.json");

export interface Customer {
  id: string;
  name: string;
  description: string | null;
  externalId: string | null;
  labels: string[];
  allowEmbeddedDesigner: boolean;
}

export interface Input {
  name: string;
  type: string;
  value: string;
  meta: string | null;
}

export interface CustomerConnection {
  id: string;
  key: string;
  isTest: boolean;
  status: string | null;
  meta: string | null;
  refreshAt: string | null;
  customer: { id: string; name: string; externalId: string | null } | null;
  inputs: { nodes: Input[] };
}

export interface Connection {
  id: string;
  key: string;
  stableKey: string;
  description: string | null;
  variableScope: "ORG" | "CUSTOMER";
  managedBy: "ORG" | "CUSTOMER" | "SYSTEM" | null;
  defaultForComponent: boolean;
  status: string | null;
  meta: string | null;
  refreshAt: string | null;
  connection: {
    key: string;
    oauth2Type: string | null;
    component: { key: string; public: boolean };
  } | null;
  oAuthRedirectConfig: {
    oAuthSuccessRedirectUri: string | null;
    oAuthFailureRedirectUri: string | null;
  } | null;
  inputs: { nodes: Input[] };
  customerConfigVariables: { nodes: CustomerConnection[] };
}

export interface MutationErrors {
  errors: { field: string; messages: string[] }[];
}

export function throwOnErrors(action: string, payload: MutationErrors) {
  if (payload.errors.length > 0) {
    const details = payload.errors
      .map((e) => `${e.field}: ${e.messages.join(", ")}`)
      .join("; ");
    throw new Error(`${action} failed: ${details}`);
  }
}

/** The provider's token response, as Prismatic stores it in a connection's meta. */
export function tokenFromMeta(meta: string | null) {
  if (!meta) return null;
  const parsed = typeof meta === "string" ? JSON.parse(meta) : meta;
  return parsed?.token ?? null;
}
