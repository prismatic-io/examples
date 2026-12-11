/**
 * Ensure that the reusable connections described in a definitions file exist in
 * a Prismatic tenant. Run this in CI/CD before importing integrations, so
 * integrations that reference a connection's stable key can find it.
 *
 * Please read README.md for instructions on how to run this script.
 */

import { parseArgs } from "node:util";
import { ClientError } from "graphql-request";
import { getClient } from "./client";
import {
  CONNECTION_TYPES,
  type ConnectionDefinition,
  readDefinitions,
  toInputExpressions,
} from "./definitions";
import {
  createConnection,
  type ExistingConnection,
  getComponentConnectionId,
  getConnectionByStableKey,
  updateConnection,
} from "./queries";

const { values } = parseArgs({
  options: {
    file: { type: "string", default: "connections.json" },
    "dry-run": { type: "boolean", default: false },
    update: { type: "boolean", default: false },
    "no-redeploy": { type: "boolean", default: false },
  },
});

const dryRun = values["dry-run"];
const definitions = readDefinitions(values.file);
const client = await getClient();

/**
 * Describe how an existing connection differs from its definition in ways this
 * script can't fix. A connection's type and component connection can't change
 * after it's created.
 */
const findConflicts = (
  existing: ExistingConnection,
  definition: ConnectionDefinition,
): string[] => {
  const conflicts: string[] = [];
  const expected = CONNECTION_TYPES[definition.type];
  if (
    existing.variableScope.toLowerCase() !== expected.variableScope ||
    existing.managedBy.toLowerCase() !== expected.managedBy
  ) {
    conflicts.push(
      `type is variableScope=${existing.variableScope}, managedBy=${existing.managedBy}; expected ${definition.type}`,
    );
  }
  if (
    existing.customer ||
    existing.isTest ||
    existing.treeLocation !== "ROOT"
  ) {
    conflicts.push("stable key belongs to a customer, test, or child record");
  }
  const component = existing.connection?.component;
  if (
    component?.key !== definition.component.key ||
    component?.public !== definition.component.public ||
    existing.connection?.key !== definition.connectionKey
  ) {
    conflicts.push(
      `uses ${component?.key}/${existing.connection?.key}; expected ${definition.component.key}/${definition.connectionKey}`,
    );
  }
  return conflicts;
};

/**
 * A ClientError's message includes the request variables, which contain
 * connection secrets. Report only the API's error messages.
 */
const describeError = (error: unknown) => {
  if (error instanceof ClientError) {
    return (
      error.response.errors?.map(({ message }) => message).join("; ") ??
      `HTTP ${error.response.status}`
    );
  }
  return error instanceof Error ? error.message : String(error);
};

let failures = 0;

for (const definition of definitions) {
  const { stableKey } = definition;
  try {
    // Read every input first, so a missing secret fails before anything changes
    const inputs = toInputExpressions(definition);
    const existing = await getConnectionByStableKey(client, stableKey);

    if (!existing) {
      if (dryRun) {
        console.log(`[would create] ${stableKey}`);
        continue;
      }
      const connection = await getComponentConnectionId(
        client,
        definition.component,
        definition.connectionKey,
      );
      await createConnection(client, {
        connection,
        key: definition.name,
        stableKey,
        description: definition.description,
        ...CONNECTION_TYPES[definition.type],
        inputs,
      });
      console.log(`[created] ${stableKey}`);
      continue;
    }

    const conflicts = findConflicts(existing, definition);
    if (conflicts.length) {
      throw new Error(
        `Existing connection doesn't match its definition: ${conflicts.join("; ")}`,
      );
    }

    if (!values.update) {
      console.log(`[exists] ${stableKey}`);
      continue;
    }

    if (dryRun) {
      console.log(`[would update] ${stableKey}`);
      continue;
    }
    await updateConnection(client, {
      id: existing.id,
      key: definition.name,
      description: definition.description,
      inputs,
      redeploy: !values["no-redeploy"],
    });
    console.log(`[updated] ${stableKey}`);
  } catch (error) {
    failures++;
    console.error(`[error] ${stableKey}: ${describeError(error)}`);
  }
}

if (failures) {
  console.error(`${failures} of ${definitions.length} connections failed.`);
  process.exit(1);
}
