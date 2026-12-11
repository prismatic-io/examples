/**
 * Write a definitions file describing the reusable connections in a tenant
 * (typically your development tenant). Inputs your organization supplies are
 * written as environment variable references, not values: this script never
 * reads credentials from Prismatic. Review the file, replace non-secret
 * references with literal values if you like, and commit it.
 *
 * Please read README.md for instructions on how to run this script.
 */

import { existsSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { getClient } from "./client";
import {
  CONNECTION_TYPES,
  type ConnectionDefinition,
  type ConnectionType,
  type InputDefinition,
} from "./definitions";
import { listConnections } from "./queries";

const { values } = parseArgs({
  options: {
    file: { type: "string", default: "connections.json" },
    force: { type: "boolean", default: false },
  },
});

if (existsSync(values.file) && !values.force) {
  throw new Error(
    `${values.file} already exists. Pass --force to overwrite it.`,
  );
}

const typeOf = (variableScope: string, managedBy: string) =>
  (Object.keys(CONNECTION_TYPES) as ConnectionType[]).find(
    (type) =>
      CONNECTION_TYPES[type].variableScope === variableScope.toLowerCase() &&
      CONNECTION_TYPES[type].managedBy === managedBy.toLowerCase(),
  );

/** Turn "acme-api-key" and "clientSecret" into ACME_API_KEY_CLIENT_SECRET */
const envVarName = (stableKey: string, inputName: string) =>
  `${stableKey}_${inputName}`
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toUpperCase();

const client = await getClient();
const connections: ConnectionDefinition[] = [];

for (const existing of await listConnections(client)) {
  const type = typeOf(existing.variableScope, existing.managedBy);
  // Skip records that aren't reusable connection definitions: per-customer
  // connections, user credentials, and Prismatic-managed build-only connections
  if (
    !type ||
    existing.customer ||
    existing.treeLocation !== "ROOT" ||
    !existing.connection
  ) {
    continue;
  }

  const inputs: Record<string, InputDefinition> = {};
  for (const { name, meta } of existing.inputs.nodes) {
    const inputScope = meta
      ? (JSON.parse(meta).inputScope ?? "org").toLowerCase()
      : "org";
    inputs[name] =
      inputScope === "org"
        ? { env: envVarName(existing.stableKey, name) }
        : { suppliedBy: inputScope };
  }

  connections.push({
    stableKey: existing.stableKey,
    name: existing.key,
    ...(existing.description ? { description: existing.description } : {}),
    type,
    component: existing.connection.component,
    connectionKey: existing.connection.key,
    inputs,
  });
}

writeFileSync(values.file, `${JSON.stringify({ connections }, null, 2)}\n`);
console.log(`Wrote ${connections.length} connections to ${values.file}.`);
