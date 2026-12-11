import { readFileSync } from "node:fs";

/**
 * The kinds of reusable connection this script manages, named after the
 * connection types in Prismatic's docs:
 *   - organization:          Organization (global) connection
 *   - organization-customer: Organization (customer) connection
 *   - customer:              Customer connection
 *   - user:                  User connection
 */
export const CONNECTION_TYPES = {
  organization: { variableScope: "org", managedBy: "org" },
  "organization-customer": { variableScope: "customer", managedBy: "org" },
  customer: { variableScope: "customer", managedBy: "customer" },
  user: { variableScope: "user", managedBy: "org" },
} as const;

export type ConnectionType = keyof typeof CONNECTION_TYPES;

/**
 * How an input gets its value:
 *   - "a string":                  a literal value your organization supplies
 *   - { "env": "VAR_NAME" }:       a value your organization supplies, read from
 *                                  an environment variable (use this for secrets)
 *   - { "suppliedBy": "customer" }: left blank for each customer (or, for an
 *                                  organization (customer) connection, for you
 *                                  to fill in per customer)
 *   - { "suppliedBy": "user" }:    left blank for each user of a user connection
 */
export type InputDefinition =
  string | { env: string } | { suppliedBy: "customer" | "user" };

export interface ConnectionDefinition {
  stableKey: string;
  name: string;
  description?: string;
  type: ConnectionType;
  component: { key: string; public: boolean };
  connectionKey: string;
  inputs: Record<string, InputDefinition>;
}

export interface DefinitionsFile {
  connections: ConnectionDefinition[];
}

/** The shape the GraphQL API expects for each connection input. */
export interface InputExpression {
  name: string;
  type: "value";
  value: string;
  meta: string;
}

export const readDefinitions = (path: string): ConnectionDefinition[] => {
  const file = JSON.parse(readFileSync(path, "utf-8")) as DefinitionsFile;
  if (!Array.isArray(file.connections)) {
    throw new Error(`${path} must contain a "connections" array.`);
  }
  for (const definition of file.connections) {
    validateDefinition(definition);
  }
  return file.connections;
};

const validateDefinition = (definition: ConnectionDefinition) => {
  const label = definition.stableKey ?? JSON.stringify(definition);
  for (const field of ["stableKey", "name", "connectionKey"] as const) {
    if (typeof definition[field] !== "string" || !definition[field]) {
      throw new Error(`Connection ${label} is missing "${field}".`);
    }
  }
  if (!(definition.type in CONNECTION_TYPES)) {
    throw new Error(
      `Connection ${label} has unknown type "${definition.type}". Use one of: ${Object.keys(CONNECTION_TYPES).join(", ")}.`,
    );
  }
  if (
    typeof definition.component?.key !== "string" ||
    typeof definition.component?.public !== "boolean"
  ) {
    throw new Error(
      `Connection ${label} needs a "component" with a "key" and a boolean "public".`,
    );
  }
  for (const [name, input] of Object.entries(definition.inputs ?? {})) {
    if (typeof input === "object" && "suppliedBy" in input) {
      const allowed =
        definition.type === "user"
          ? input.suppliedBy === "user"
          : definition.type !== "organization" &&
            input.suppliedBy === "customer";
      if (!allowed) {
        throw new Error(
          `Input "${name}" of ${label} can't be supplied by "${input.suppliedBy}" on a ${definition.type} connection.`,
        );
      }
    }
  }
};

/**
 * Convert a definition's inputs into input expressions, reading secret values
 * from environment variables. Each input records who supplies it
 * (inputScope) and who manages it (managedBy).
 */
export const toInputExpressions = (
  definition: ConnectionDefinition,
): InputExpression[] =>
  Object.entries(definition.inputs ?? {}).map(([name, input]) => {
    if (typeof input === "object" && "suppliedBy" in input) {
      const meta =
        input.suppliedBy === "user"
          ? { inputScope: "user", managedBy: "user" }
          : {
              inputScope: "customer",
              managedBy: CONNECTION_TYPES[definition.type].managedBy,
            };
      return { name, type: "value", value: "", meta: JSON.stringify(meta) };
    }

    let value: string;
    if (typeof input === "string") {
      value = input;
    } else {
      const envValue = process.env[input.env];
      if (envValue === undefined || envValue === "") {
        throw new Error(
          `Input "${name}" of ${definition.stableKey} reads environment variable ${input.env}, which is not set.`,
        );
      }
      value = envValue;
    }
    return {
      name,
      type: "value",
      value,
      meta: JSON.stringify({ inputScope: "org", managedBy: "org" }),
    };
  });
