import path from "path";
import { messageOf } from "./client";

// This script's backups: customers and connections, as two plain JSON files.
export const backupDirectory = path.join(import.meta.dirname, "backups");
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

/**
 * Command output: one "[status] label" line per item, an "[error] label: message"
 * line per failure, and a count of each status at the end. Any error makes the
 * command exit with code 1.
 */
export function createReport() {
  const counts = new Map<string, number>();
  const count = (status: string) =>
    counts.set(status, (counts.get(status) ?? 0) + 1);

  return {
    item(status: string, label: string) {
      count(status);
      console.log(`[${status}] ${label}`);
    },
    error(label: string, error: unknown) {
      count("error");
      console.error(`[error] ${label}: ${messageOf(error)}`);
    },
    finish() {
      const summary = [...counts]
        .map(([status, n]) => `${n} ${status}`)
        .join(", ");
      console.log(`\nDone. ${summary || "Nothing to do."}`);
      if (counts.get("error")) process.exitCode = 1;
    },
  };
}
