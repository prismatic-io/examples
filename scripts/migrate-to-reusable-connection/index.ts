/**
 * Please read README.md for instructions on how to run this script.
 *
 * This script moves instances of an integration from an integration-scoped
 * connection to a reusable customer connection. For each instance, it copies
 * the instance's connection (including OAuth 2.0 tokens) into a customer
 * connection, updates the instance to a version of the integration that
 * references the reusable connection, points the instance at the customer
 * connection, and redeploys the instance.
 *
 * This script never prints access tokens, refresh tokens or other credentials.
 */

import fetchRetry from "fetch-retry";
import { ClientError, GraphQLClient } from "graphql-request";
import { parseArgs } from "node:util";
import {
  CREATE_CUSTOMER_CONNECTION,
  type CreateCustomerConnectionResult,
  type CustomerConnection,
  DELETE_CUSTOMER_CONNECTION,
  type DeleteCustomerConnectionResult,
  DEPLOY_INSTANCE,
  type DeployInstanceResult,
  GET_CUSTOMER_CONNECTIONS,
  GET_INSTANCE_CONNECTION,
  GET_INSTANCE_CONNECTIONS,
  GET_INSTANCES,
  GET_INTEGRATION,
  type GetCustomerConnectionsResult,
  type GetInstanceConnectionResult,
  type GetInstanceConnectionsResult,
  type GetInstancesResult,
  type GetIntegrationResult,
  type Instance,
  type InstanceConfigVariable,
  RESTORE_INSTANCE_CONNECTION_INPUTS,
  RESTORE_INSTANCE_CONNECTION_TOKENS,
  type RestoreInstanceConnectionInputsResult,
  type RestoreInstanceConnectionTokensResult,
  SET_CUSTOMER_CONNECTION_TOKENS,
  SET_INSTANCE_CONNECTION,
  type SetCustomerConnectionTokensResult,
  type SetInstanceConnectionResult,
  UPDATE_INSTANCE_VERSION,
  type UpdateInstanceVersionResult,
} from "./queries";

const { values } = parseArgs({
  options: {
    "integration-id": { type: "string" },
    "connection-key": { type: "string" },
    "target-connection-key": { type: "string" },
    "target-version": { type: "string" },
    "customer-external-id": { type: "string", multiple: true },
    "connection-per-instance": { type: "boolean", default: false },
    "use-existing-connections": { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});

const integrationId = values["integration-id"];
const connectionKey = values["connection-key"];
if (!integrationId || !connectionKey) {
  throw new Error(
    "You must provide --integration-id and --connection-key. See README.md.",
  );
}
const targetConnectionKey = values["target-connection-key"] ?? connectionKey;
const targetVersionNumber = values["target-version"]
  ? Number.parseInt(values["target-version"], 10)
  : undefined;
if (targetVersionNumber !== undefined && Number.isNaN(targetVersionNumber)) {
  throw new Error("--target-version must be a version number, like 5.");
}
const customerExternalIds = values["customer-external-id"];
const connectionPerInstance = values["connection-per-instance"];
const useExistingConnections = values["use-existing-connections"];
const dryRun = values["dry-run"];

/**
 * Set up GraphQL Client. You must set a PRISMATIC_API_KEY environment variable.
 * For example, run
 *   PRISMATIC_API_KEY=$(prism me:token) npm run start
 */
const API_ENDPOINT = process.env.PRISMATIC_URL
  ? `${process.env.PRISMATIC_URL}/api`
  : "https://app.prismatic.io/api";

const { PRISMATIC_API_KEY } = process.env;
if (!PRISMATIC_API_KEY) {
  throw new Error("You must set a PRISMATIC_API_KEY environment variable.");
}
const client = new GraphQLClient(API_ENDPOINT, {
  headers: { Authorization: `Bearer ${PRISMATIC_API_KEY}` },
  fetch: fetchRetry(fetch, { retries: 5, retryDelay: 800 }),
});

/**
 * Send a GraphQL request. Errors from graphql-request include the request's
 * variables, which can contain OAuth tokens, so only the API's error messages
 * are rethrown.
 */
const request = async <T>(
  document: string,
  variables: Record<string, unknown>,
): Promise<T> => {
  try {
    return await client.request<T>(document, variables);
  } catch (error) {
    if (error instanceof ClientError) {
      const messages =
        error.response.errors?.map(({ message }) => message).join("; ") ||
        `HTTP ${error.response.status}`;
      throw new Error(messages);
    }
    throw error;
  }
};

/** Throw if a mutation returned validation errors */
const assertNoErrors = (
  operation: string,
  errors: { field: string; messages: string[] }[] | undefined,
) => {
  if (errors?.length) {
    const details = errors
      .map(({ field, messages }) => `${field}: ${messages.join(", ")}`)
      .join("; ");
    throw new Error(`${operation} failed: ${details}`);
  }
};

interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  tokenType: string | null;
  expiresIn: number | null;
  refreshAt: string | null;
  context: string | null;
  additionalTokenFields: string | null;
}

const STANDARD_TOKEN_FIELDS = new Set([
  "access_token",
  "refresh_token",
  "token_type",
  "expires_in",
]);

/**
 * Read OAuth 2.0 tokens from an instance connection's `meta` field.
 * Returns null if the connection has no access token.
 */
const getTokens = (
  configVariable: InstanceConfigVariable,
): OAuthTokens | null => {
  if (!configVariable.meta) {
    return null;
  }
  let meta: { token?: Record<string, unknown>; context?: unknown };
  try {
    meta = JSON.parse(configVariable.meta);
  } catch {
    return null;
  }
  const token = meta.token;
  if (!token || typeof token.access_token !== "string" || !token.access_token) {
    return null;
  }
  const additionalFields = Object.fromEntries(
    Object.entries(token).filter(([key]) => !STANDARD_TOKEN_FIELDS.has(key)),
  );
  const expiresIn = Number.parseInt(String(token.expires_in ?? ""), 10);
  return {
    accessToken: token.access_token,
    refreshToken:
      typeof token.refresh_token === "string" ? token.refresh_token : null,
    tokenType: typeof token.token_type === "string" ? token.token_type : null,
    expiresIn: Number.isNaN(expiresIn) ? null : expiresIn,
    refreshAt: configVariable.refreshAt,
    context: meta.context ? JSON.stringify(meta.context) : null,
    additionalTokenFields: Object.keys(additionalFields).length
      ? JSON.stringify(additionalFields)
      : null,
  };
};

const isEmptyValue = (value: string | null | undefined) =>
  value === null || value === undefined || value === "" || value === "[]";

const describe = (instance: Instance) =>
  `"${instance.name}" (customer "${instance.customer.name}", v${instance.integration.versionNumber})`;

// Look up the integration and the version that instances should move to
const { integration } = await request<GetIntegrationResult>(GET_INTEGRATION, {
  integrationId,
  latestAvailable: targetVersionNumber === undefined,
  versionNumber: targetVersionNumber,
});
const targetVersion = integration.versionAt;
if (!targetVersion) {
  throw new Error(
    targetVersionNumber === undefined
      ? `Integration "${integration.name}" has no available published versions.`
      : `Integration "${integration.name}" has no version ${targetVersionNumber}.`,
  );
}

// Confirm that the target version references a reusable customer connection
const targetConfigVariable = targetVersion.requiredConfigVariables.nodes.find(
  ({ key }) => key === targetConnectionKey,
);
const reusableConnection = targetConfigVariable?.scopedConfigVariable;
if (
  !reusableConnection ||
  reusableConnection.variableScope !== "CUSTOMER" ||
  reusableConnection.managedBy !== "CUSTOMER"
) {
  throw new Error(
    `Version ${targetVersion.versionNumber} of "${integration.name}" must have a connection named "${targetConnectionKey}" that references a reusable customer connection.`,
  );
}
const isOAuth = Boolean(reusableConnection.connection.oauth2Type);
const reusableInputs = new Map(
  reusableConnection.inputs.nodes.map(({ name, value }) => [name, value]),
);

console.log(
  `Migrating instances of "${integration.name}" to version ${targetVersion.versionNumber}, which uses the reusable connection "${reusableConnection.key}" (stable key "${reusableConnection.stableKey}").`,
);
if (dryRun) {
  console.log("Dry run: no changes will be made.");
}

// Fetch all instances of every version of the integration
const instances: Instance[] = [];
let startCursor = "";
let hasNextPage = false;
do {
  const result = await request<GetInstancesResult>(GET_INSTANCES, {
    versionSequenceId: integration.versionSequenceId,
    startCursor,
  });
  instances.push(...result.instances.nodes);
  startCursor = result.instances.pageInfo.endCursor;
  hasNextPage = result.instances.pageInfo.hasNextPage;
} while (hasNextPage);

const selectedInstances = customerExternalIds
  ? instances.filter(({ customer }) =>
      customerExternalIds.includes(customer.externalId ?? ""),
    )
  : instances;
console.log(`Found ${selectedInstances.length} instance(s).\n`);

// Customer connections for the reusable connection, by customer ID
const customerConnectionCache = new Map<string, CustomerConnection[]>();
const getCustomerConnections = async (customerId: string) => {
  const cached = customerConnectionCache.get(customerId);
  if (cached) {
    return cached;
  }
  const result = await request<GetCustomerConnectionsResult>(
    GET_CUSTOMER_CONNECTIONS,
    { customerId, stableKey: reusableConnection.stableKey },
  );
  const connections = result.customerConfigVariables.nodes;
  customerConnectionCache.set(customerId, connections);
  return connections;
};

/**
 * The name of the customer connection this script creates. The script finds
 * connections it created earlier by this name, so re-running it is safe.
 */
const getConnectionName = (instance: Instance) =>
  connectionPerInstance
    ? `${reusableConnection.key} (${instance.name})`
    : reusableConnection.key;

/** Find a customer connection that this instance can use without creating one */
const findCustomerConnection = async (
  instance: Instance,
): Promise<{ connection: CustomerConnection; reason: string } | undefined> => {
  const connections = await getCustomerConnections(instance.customer.id);
  const name = getConnectionName(instance);
  const created = connections.find(({ key }) => key === name);
  if (created) {
    return {
      connection: created,
      reason: `existing customer connection "${name}"`,
    };
  }
  if (useExistingConnections && !connectionPerInstance) {
    if (connections.length === 1) {
      return {
        connection: connections[0],
        reason: `the customer's existing connection "${connections[0].key ?? connections[0].id}"`,
      };
    }
  }
  return undefined;
};

type Result = "migrated" | "would migrate" | "skipped" | "failed";
const results: { instance: Instance; result: Result; detail: string }[] = [];
const record = (instance: Instance, result: Result, detail: string) => {
  results.push({ instance, result, detail });
  console.log(`  ${result}: ${detail}`);
};

/** Point an instance that's on the target version at a customer connection and deploy it */
const attachAndDeploy = async (
  instanceId: string,
  customerConnectionId: string,
) => {
  const setResult = await request<SetInstanceConnectionResult>(
    SET_INSTANCE_CONNECTION,
    { instanceId, key: targetConnectionKey, customerConnectionId },
  );
  assertNoErrors(
    "Setting the instance's connection",
    setResult.updateInstanceConfigVariables.errors,
  );
  const deployResult = await request<DeployInstanceResult>(DEPLOY_INSTANCE, {
    instanceId,
  });
  assertNoErrors("Deploying the instance", deployResult.deployInstance.errors);
};

/**
 * Return an instance to its original version and connection after a failed
 * migration. The instance's original connection values were removed when it
 * moved to the new version, so they're restored from the values read earlier.
 */
const rollBack = async (
  instance: Instance,
  configVariable: InstanceConfigVariable,
  tokens: OAuthTokens | null,
) => {
  const versionResult = await request<UpdateInstanceVersionResult>(
    UPDATE_INSTANCE_VERSION,
    { instanceId: instance.id, versionId: instance.integration.id },
  );
  assertNoErrors(
    "Restoring the instance's version",
    versionResult.updateInstance.errors,
  );
  const inputs = configVariable.inputs.nodes.map(({ name, type, value }) => ({
    name,
    type: type.toLowerCase(),
    value,
  }));
  const inputsResult = await request<RestoreInstanceConnectionInputsResult>(
    RESTORE_INSTANCE_CONNECTION_INPUTS,
    {
      instanceId: instance.id,
      key: connectionKey,
      values: JSON.stringify(inputs),
    },
  );
  assertNoErrors(
    "Restoring the connection's inputs",
    inputsResult.updateInstanceConfigVariables.errors,
  );
  if (tokens) {
    const { instance: restored } = await request<GetInstanceConnectionResult>(
      GET_INSTANCE_CONNECTION,
      { instanceId: instance.id },
    );
    const restoredConfigVariable = restored.configVariables.nodes.find(
      ({ requiredConfigVariable }) =>
        requiredConfigVariable.key === connectionKey,
    );
    if (!restoredConfigVariable) {
      throw new Error(`Connection "${connectionKey}" not found after rollback`);
    }
    const tokensResult = await request<RestoreInstanceConnectionTokensResult>(
      RESTORE_INSTANCE_CONNECTION_TOKENS,
      { id: restoredConfigVariable.id, ...tokens },
    );
    assertNoErrors(
      "Restoring the connection's tokens",
      tokensResult.updateOAuth2Connection.errors,
    );
  }
  const deployResult = await request<DeployInstanceResult>(DEPLOY_INSTANCE, {
    instanceId: instance.id,
  });
  assertNoErrors(
    "Redeploying the instance",
    deployResult.deployInstance.errors,
  );
};

/** Instances to migrate per customer, used to warn about shared connections */
const instancesPerCustomer = new Map<string, number>();
for (const { customer } of selectedInstances) {
  instancesPerCustomer.set(
    customer.id,
    (instancesPerCustomer.get(customer.id) ?? 0) + 1,
  );
}

for (const instance of selectedInstances) {
  console.log(`Instance ${describe(instance)}`);
  // The instance list was read at the start of the run. Re-read this instance's
  // connection values immediately before changing it, in case its tokens were
  // refreshed in the meantime.
  if (!dryRun) {
    const { instance: current } = await request<GetInstanceConnectionsResult>(
      GET_INSTANCE_CONNECTIONS,
      { instanceId: instance.id },
    );
    instance.configVariables = current.configVariables;
  }
  const configVariables = instance.configVariables.nodes;

  // Instances already on the target version
  if (instance.integration.id === targetVersion.id) {
    const targetValue = configVariables.find(
      ({ requiredConfigVariable }) =>
        requiredConfigVariable.key === targetConnectionKey,
    );
    if (targetValue?.customerConfigVariable) {
      record(instance, "skipped", "already uses a customer connection");
      continue;
    }
    // A previous run may have stopped after updating the version.
    // The original connection values are gone, so only an existing customer connection can be used.
    const existing = await findCustomerConnection(instance);
    if (!existing) {
      record(
        instance,
        "skipped",
        "on the target version without a customer connection, and no customer connection to attach; the customer must connect in the config wizard",
      );
      continue;
    }
    if (dryRun) {
      record(
        instance,
        "would migrate",
        `would attach ${existing.reason} and deploy`,
      );
      continue;
    }
    try {
      await attachAndDeploy(instance.id, existing.connection.id);
      record(instance, "migrated", `attached ${existing.reason} and deployed`);
    } catch (error) {
      record(instance, "failed", (error as Error).message);
    }
    continue;
  }

  if (instance.integration.versionNumber > targetVersion.versionNumber) {
    record(
      instance,
      "skipped",
      "is on a newer version than the target version",
    );
    continue;
  }

  if (!instance.enabled) {
    record(
      instance,
      "skipped",
      "is disabled; deploying it would enable it, so migrate it separately",
    );
    continue;
  }

  const configVariable = configVariables.find(
    ({ requiredConfigVariable }) =>
      requiredConfigVariable.key === connectionKey,
  );
  if (
    !configVariable ||
    configVariable.requiredConfigVariable.dataType !== "CONNECTION"
  ) {
    record(instance, "skipped", `has no connection named "${connectionKey}"`);
    continue;
  }
  if (configVariable.customerConfigVariable) {
    record(instance, "skipped", "already uses a customer connection");
    continue;
  }

  // Read the current credentials before anything changes.
  // Moving the instance to the new version removes them from the instance.
  const tokens = isOAuth ? getTokens(configVariable) : null;
  if (isOAuth) {
    if (!tokens) {
      record(
        instance,
        "skipped",
        "has no OAuth 2.0 tokens to copy (the connection was never authorized, or your user can't view sensitive data)",
      );
      continue;
    }
    if (configVariable.status !== "ACTIVE") {
      record(
        instance,
        "skipped",
        `connection status is ${configVariable.status}; the customer must reconnect`,
      );
      continue;
    }
  }

  // Values the reusable connection doesn't define come from the instance
  const customerInputs = configVariable.inputs.nodes
    .filter(
      ({ name, value }) => !reusableInputs.has(name) && !isEmptyValue(value),
    )
    .map(({ name, type, value }) => ({
      name,
      type: type.toLowerCase(),
      value,
    }));
  // Tokens issued to one OAuth 2.0 client can't be refreshed with another client's credentials
  const differentInputs = configVariable.inputs.nodes
    .filter(
      ({ name, value }) =>
        reusableInputs.has(name) &&
        !isEmptyValue(value) &&
        reusableInputs.get(name) !== value,
    )
    .map(({ name }) => name);
  if (differentInputs.length) {
    console.log(
      `  warning: the reusable connection's ${differentInputs.join(", ")} differ from this instance's values, and the reusable connection's values will be used`,
    );
  }

  const existing = await findCustomerConnection(instance);
  const otherConnections = (await getCustomerConnections(instance.customer.id))
    .length;
  if (!existing && otherConnections > 0) {
    console.log(
      `  note: this customer already has ${otherConnections} connection(s) for the reusable connection; a new one will be created${connectionPerInstance ? "" : " (use --use-existing-connections to use theirs)"}`,
    );
  }
  if (
    !existing &&
    !connectionPerInstance &&
    (instancesPerCustomer.get(instance.customer.id) ?? 0) > 1
  ) {
    console.log(
      `  note: this customer has ${instancesPerCustomer.get(instance.customer.id)} instances; they'll share this instance's credentials (use --connection-per-instance to keep them separate)`,
    );
  }
  if (dryRun) {
    const connectionStep = existing
      ? `use ${existing.reason}`
      : `create customer connection "${getConnectionName(instance)}" with ${isOAuth ? "the instance's OAuth 2.0 tokens" : "the instance's connection values"}`;
    if (!existing) {
      // Later instances of this customer would use the connection created here
      (await getCustomerConnections(instance.customer.id)).push({
        id: "(not created during a dry run)",
        key: getConnectionName(instance),
        status: null,
      });
    }
    record(
      instance,
      "would migrate",
      `would ${connectionStep}, move to v${targetVersion.versionNumber} and deploy`,
    );
    continue;
  }

  let versionChanged = false;
  let createdConnectionId: string | undefined;
  try {
    // Create the customer connection, or reuse one from an earlier instance or run.
    // An existing connection's tokens aren't replaced: they may have been refreshed since.
    let customerConnectionId = existing?.connection.id;
    if (!customerConnectionId) {
      const name = getConnectionName(instance);
      const createResult = await request<CreateCustomerConnectionResult>(
        CREATE_CUSTOMER_CONNECTION,
        {
          reusableConnectionId: reusableConnection.id,
          customerId: instance.customer.id,
          key: name,
          inputs: customerInputs,
        },
      );
      assertNoErrors(
        "Creating the customer connection",
        createResult.createCustomerConfigVariable.errors,
      );
      const created =
        createResult.createCustomerConfigVariable.customerConfigVariable;
      if (!created) {
        throw new Error(
          "Creating the customer connection returned no connection",
        );
      }
      customerConnectionId = created.id;
      createdConnectionId = created.id;
      (await getCustomerConnections(instance.customer.id)).push({
        id: created.id,
        key: name,
        status: null,
      });
      if (tokens) {
        // Customer connections start out pending; marking it active lets Prismatic refresh its tokens
        const tokensResult = await request<SetCustomerConnectionTokensResult>(
          SET_CUSTOMER_CONNECTION_TOKENS,
          { id: created.id, ...tokens },
        );
        assertNoErrors(
          "Saving tokens to the customer connection",
          tokensResult.updateCustomerOAuth2Connection.errors,
        );
      }
      console.log(`  created customer connection "${name}"`);
    } else {
      console.log(`  using ${existing?.reason}`);
    }

    // Move the instance to the target version. Other config variable values carry over.
    const versionResult = await request<UpdateInstanceVersionResult>(
      UPDATE_INSTANCE_VERSION,
      { instanceId: instance.id, versionId: targetVersion.id },
    );
    assertNoErrors(
      "Updating the instance's version",
      versionResult.updateInstance.errors,
    );
    versionChanged = true;

    await attachAndDeploy(instance.id, customerConnectionId);
    record(
      instance,
      "migrated",
      `now on v${targetVersion.versionNumber} using a customer connection`,
    );
  } catch (error) {
    const message = (error as Error).message;
    let detail = message;
    let restored = true;
    if (versionChanged) {
      try {
        await rollBack(instance, configVariable, tokens);
        detail = `${message} (rolled back to v${instance.integration.versionNumber})`;
      } catch (rollbackError) {
        restored = false;
        detail = `${message}; rollback also failed: ${(rollbackError as Error).message}. Check this instance.`;
      }
    }
    // The instance keeps refreshing its own tokens after a rollback, so the copy
    // in a connection created by this attempt could go stale. Remove it; the next
    // run creates a fresh one.
    if (createdConnectionId && restored) {
      try {
        const deleteResult = await request<DeleteCustomerConnectionResult>(
          DELETE_CUSTOMER_CONNECTION,
          { id: createdConnectionId },
        );
        assertNoErrors(
          "Deleting the customer connection",
          deleteResult.deleteCustomerConfigVariable.errors,
        );
        const connections = await getCustomerConnections(instance.customer.id);
        connections.splice(
          connections.findIndex(({ id }) => id === createdConnectionId),
          1,
        );
      } catch (deleteError) {
        detail = `${detail}; couldn't delete the customer connection it created: ${(deleteError as Error).message}`;
      }
    }
    record(instance, "failed", detail);
  }
}

// Summary
const counts = new Map<Result, number>();
for (const { result } of results) {
  counts.set(result, (counts.get(result) ?? 0) + 1);
}
console.log(
  `\nDone. ${[...counts].map(([result, count]) => `${count} ${result}`).join(", ") || "Nothing to do."}`,
);
if (counts.get("failed")) {
  process.exitCode = 1;
}
