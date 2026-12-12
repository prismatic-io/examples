/**
 * `npm run restore`: run against the new tenant, before you create instances
 * there. Reads backups/customers.json and backups/connections.json and creates,
 * in order:
 *   1. each customer that doesn't exist yet (matched by external ID, or name)
 *   2. each reusable connection that doesn't exist yet (matched by stable key),
 *      with its OAuth token if it is organization-wide
 *   3. each connection's customer records and test credentials
 * Anything that already exists is left alone, so it is safe to run again.
 * With --dry-run it only reads, and prints what it would create.
 */

import { gql } from "graphql-request";
import {
  getTokens,
  messageOf,
  MutationErrors,
  readBackupFile,
  request,
  throwOnErrors,
} from "./client";
import { findCustomer, listCustomerConnections } from "./queries";
import {
  Connection,
  connectionsFile,
  createReport,
  Customer,
  CustomerConnection,
  customersFile,
  Input,
} from "./types";

/** What happened to one customer, connection or customer record. */
type Status = "created" | "exists" | "skipped" | "would create";

/** Settings for this run, and the list of things a person still has to do. */
interface Run {
  dryRun: boolean;
  manual: string[];
}

/**
 * Run the steps that follow a create. If one fails, the record exists but is not
 * finished, and running the restore again will not retry it, so say so.
 */
async function finishCreated(steps: () => Promise<void>) {
  try {
    await steps();
  } catch (error) {
    throw new Error(
      `created, but not finished: ${messageOf(error)}. Finish it by hand in this tenant; running the restore again will not retry it.`
    );
  }
}

/** Inputs are read back with an uppercase type ("VALUE") and written lowercase. */
function toInputExpressions(inputs: Input[]) {
  return inputs.map((input) => ({
    name: input.name,
    type: input.type.toLowerCase(),
    value: input.value ?? "",
    meta: input.meta,
  }));
}

// Customers

const createCustomerMutation = gql`
  mutation createCustomer(
    $name: String!
    $description: String
    $externalId: String
    $labels: [String]
    $allowEmbeddedDesigner: Boolean
  ) {
    createCustomer(
      input: {
        name: $name
        description: $description
        externalId: $externalId
        labels: $labels
        allowEmbeddedDesigner: $allowEmbeddedDesigner
      }
    ) {
      errors {
        field
        messages
      }
    }
  }
`;

async function restoreCustomer(customer: Customer, run: Run): Promise<Status> {
  if (await findCustomer(customer)) return "exists";
  if (run.dryRun) return "would create";
  const response = await request<{ createCustomer: MutationErrors }>(
    createCustomerMutation,
    {
      name: customer.name,
      description: customer.description,
      externalId: customer.externalId,
      labels: customer.labels,
      allowEmbeddedDesigner: customer.allowEmbeddedDesigner,
    }
  );
  throwOnErrors("Create customer", response.createCustomer);
  return "created";
}

// Connections

const findConnectionQuery = gql`
  query findConnection($stableKey: String!) {
    scopedConfigVariables(stableKey: $stableKey, first: 5) {
      nodes {
        id
        variableScope
        managedBy
        isTest
        treeLocation
        customer {
          id
        }
        connection {
          key
          component {
            key
            public
          }
        }
      }
    }
  }
`;

interface ExistingConnection {
  id: string;
  variableScope: string;
  managedBy: string | null;
  isTest: boolean;
  treeLocation: string;
  customer: { id: string } | null;
  connection: {
    key: string;
    component: { key: string; public: boolean };
  } | null;
}

/**
 * How a connection that already has this stable key differs from the backup in
 * ways the restore can't fix. Adapted from findConflicts in
 * scripts/sync-reusable-connections.
 */
function findConflicts(existing: ExistingConnection, backup: Connection) {
  const conflicts: string[] = [];
  if (
    existing.variableScope !== backup.variableScope ||
    existing.managedBy !== backup.managedBy
  ) {
    conflicts.push(
      `it is ${existing.variableScope}/${existing.managedBy}, the backup is ${backup.variableScope}/${backup.managedBy}`
    );
  }
  if (existing.customer || existing.isTest || existing.treeLocation !== "ROOT") {
    conflicts.push("the stable key belongs to a customer, test or child record");
  }
  const found = existing.connection;
  const wanted = backup.connection;
  if (
    found?.key !== wanted?.key ||
    found?.component.key !== wanted?.component.key ||
    found?.component.public !== wanted?.component.public
  ) {
    conflicts.push(
      `it uses ${found?.component.key}/${found?.key}, the backup uses ${wanted?.component.key}/${wanted?.key}`
    );
  }
  return conflicts;
}

const findComponentConnectionsQuery = gql`
  query findComponentConnections($key: String!, $public: Boolean) {
    components(key: $key, public: $public, allVersions: false, first: 5) {
      nodes {
        connections {
          nodes {
            id
            key
          }
        }
      }
    }
  }
`;

/**
 * The ID of the component connection this connection is built on. IDs differ
 * between tenants, so it is looked up by component key and connection key.
 */
async function findComponentConnectionId(connection: Connection) {
  if (!connection.connection) return null;
  const { component, key } = connection.connection;
  const response = await request<{
    components: {
      nodes: { connections: { nodes: { id: string; key: string }[] } }[];
    };
  }>(findComponentConnectionsQuery, {
    key: component.key,
    public: component.public,
  });
  return (
    response.components.nodes[0]?.connections.nodes.find((c) => c.key === key)
      ?.id ?? null
  );
}

const createConnectionMutation = gql`
  mutation createConnection(
    $key: String!
    $stableKey: String!
    $description: String
    $variableScope: String!
    $managedBy: String
    $connection: ID
    $inputs: [InputExpression]
    $oAuthRedirectConfig: OAuthRedirectConfigInput
  ) {
    createScopedConfigVariable(
      input: {
        key: $key
        stableKey: $stableKey
        description: $description
        variableScope: $variableScope
        managedBy: $managedBy
        connection: $connection
        inputs: $inputs
        oAuthRedirectConfig: $oAuthRedirectConfig
      }
    ) {
      scopedConfigVariable {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;

// defaultForComponent cannot be set when the connection is created.
const setDefaultForComponentMutation = gql`
  mutation setDefaultForComponent($id: ID!) {
    updateScopedConfigVariable(input: { id: $id, defaultForComponent: true }) {
      errors {
        field
        messages
      }
    }
  }
`;

const importConnectionTokenMutation = gql`
  mutation importConnectionToken(
    $id: ID!
    $accessToken: String!
    $refreshToken: String
    $tokenType: String
    $expiresIn: Int
    $refreshAt: DateTime
    $context: String
    $additionalTokenFields: String
  ) {
    updateScopedOAuth2Connection(
      input: {
        id: $id
        status: "active"
        accessToken: $accessToken
        refreshToken: $refreshToken
        tokenType: $tokenType
        expiresIn: $expiresIn
        refreshAt: $refreshAt
        context: $context
        additionalTokenFields: $additionalTokenFields
      }
    ) {
      errors {
        field
        messages
      }
    }
  }
`;

/**
 * Create a reusable connection, unless one with its stable key exists. Returns
 * its ID in this tenant, or null in a dry run when it would be created.
 */
async function restoreConnection(
  connection: Connection,
  run: Run
): Promise<{ id: string | null; status: Status }> {
  const found = await request<{
    scopedConfigVariables: { nodes: ExistingConnection[] };
  }>(findConnectionQuery, { stableKey: connection.stableKey });
  const { nodes } = found.scopedConfigVariables;
  const existing =
    nodes.find((n) => n.treeLocation === "ROOT" && !n.customer && !n.isTest) ??
    nodes[0];
  if (existing) {
    const conflicts = findConflicts(existing, connection);
    if (conflicts.length > 0) {
      throw new Error(
        `a connection with stable key "${connection.stableKey}" exists but does not match the backup: ${conflicts.join("; ")}`
      );
    }
    return { id: existing.id, status: "exists" };
  }

  const componentConnectionId = await findComponentConnectionId(connection);
  if (!componentConnectionId) {
    throw new Error(
      `component "${connection.connection?.component.key}" is not published in this tenant, or has no connection "${connection.connection?.key}". Publish your custom components first.`
    );
  }
  if (run.dryRun) return { id: null, status: "would create" };

  const created = await request<{
    createScopedConfigVariable: MutationErrors & {
      scopedConfigVariable: { id: string };
    };
  }>(createConnectionMutation, {
    key: connection.key,
    stableKey: connection.stableKey,
    description: connection.description,
    variableScope: connection.variableScope.toLowerCase(),
    managedBy: connection.managedBy?.toLowerCase() ?? null,
    connection: componentConnectionId,
    inputs: toInputExpressions(connection.inputs.nodes),
    oAuthRedirectConfig: connection.oAuthRedirectConfig,
  });
  throwOnErrors("Create connection", created.createScopedConfigVariable);
  const { id } = created.createScopedConfigVariable.scopedConfigVariable;

  await finishCreated(async () => {
    if (connection.defaultForComponent) {
      const update = await request<{
        updateScopedConfigVariable: MutationErrors;
      }>(setDefaultForComponentMutation, { id });
      throwOnErrors(
        "Mark as the component default",
        update.updateScopedConfigVariable
      );
    }

    // An organization-wide OAuth connection: carry its token so nobody re-authorizes.
    if (connection.variableScope === "ORG" && connection.connection?.oauth2Type) {
      const tokens = getTokens(connection.meta, connection.refreshAt);
      if (tokens) {
        const update = await request<{
          updateScopedOAuth2Connection: MutationErrors;
        }>(importConnectionTokenMutation, { id, ...tokens });
        throwOnErrors(
          "Import the OAuth token",
          update.updateScopedOAuth2Connection
        );
      } else {
        run.manual.push(
          `${connection.key}: never authorized in the old tenant. Authorize it in the new tenant.`
        );
      }
    }
  });

  return { id, status: "created" };
}

// Customer records of a connection

const createCustomerConnectionMutation = gql`
  mutation createCustomerConnection(
    $scopedConfigVariable: ID!
    $customer: ID
    $key: String
    $isTest: Boolean
    $inputs: [InputExpression]
  ) {
    createCustomerConfigVariable(
      input: {
        scopedConfigVariable: $scopedConfigVariable
        customer: $customer
        key: $key
        isTest: $isTest
        inputs: $inputs
      }
    ) {
      customerConfigVariable {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;

const importCustomerConnectionTokenMutation = gql`
  mutation importCustomerConnectionToken(
    $id: ID!
    $accessToken: String!
    $refreshToken: String
    $tokenType: String
    $expiresIn: Int
    $refreshAt: DateTime
    $context: String
    $additionalTokenFields: String
  ) {
    updateCustomerOAuth2Connection(
      input: {
        id: $id
        status: "active"
        accessToken: $accessToken
        refreshToken: $refreshToken
        tokenType: $tokenType
        expiresIn: $expiresIn
        refreshAt: $refreshAt
        context: $context
        additionalTokenFields: $additionalTokenFields
      }
    ) {
      errors {
        field
        messages
      }
    }
  }
`;

/**
 * Create one customer's record of a connection, or the connection's test
 * credentials (a record with no customer). connectionId is null in a dry run
 * when the connection itself would be created.
 */
async function restoreCustomerConnection(
  connection: Connection,
  connectionId: string | null,
  record: CustomerConnection,
  label: string,
  run: Run
): Promise<Status> {
  // A customer-activated OAuth connection the customer never authorized has
  // nothing worth copying: the customer authorizes it in the new tenant.
  if (
    connection.connection?.oauth2Type &&
    connection.managedBy === "CUSTOMER" &&
    !record.isTest &&
    record.status !== "ACTIVE"
  ) {
    run.manual.push(
      `${label}: never authorized in the old tenant. Skipped; the customer activates it from the marketplace.`
    );
    return "skipped";
  }
  const customerId = record.customer
    ? ((await findCustomer(record.customer)) ?? null)
    : null;
  if (record.customer && !customerId) {
    // In a dry run, customers are not created first. The customer is in
    // customers.json (both come from the same tenant), so a real run creates it.
    if (run.dryRun) return "would create";
    run.manual.push(`${label}: customer not found in this tenant. Skipped.`);
    return "skipped";
  }

  if (!connectionId) return "would create";
  const existing = await listCustomerConnections(
    connection.stableKey,
    customerId
  );
  const match = existing.find((r) =>
    record.isTest ? r.isTest && !r.customer : r.customer?.id === customerId
  );
  if (match) return "exists";
  if (run.dryRun) return "would create";

  const response = await request<{
    createCustomerConfigVariable: MutationErrors & {
      customerConfigVariable: { id: string };
    };
  }>(createCustomerConnectionMutation, {
    scopedConfigVariable: connectionId,
    customer: customerId,
    key: record.key,
    isTest: record.isTest,
    inputs: toInputExpressions(record.inputs.nodes),
  });
  throwOnErrors(
    "Create customer connection",
    response.createCustomerConfigVariable
  );
  const { id } = response.createCustomerConfigVariable.customerConfigVariable;

  if (connection.connection?.oauth2Type) {
    // A customer's OAuth token is returned only to users of that customer, so the
    // backup holds a token for test credentials only.
    const tokens = getTokens(record.meta, record.refreshAt);
    if (tokens) {
      await finishCreated(async () => {
        const update = await request<{
          updateCustomerOAuth2Connection: MutationErrors;
        }>(importCustomerConnectionTokenMutation, { id, ...tokens });
        throwOnErrors(
          "Import the OAuth token",
          update.updateCustomerOAuth2Connection
        );
      });
    } else if (connection.managedBy === "CUSTOMER") {
      run.manual.push(
        `${label}: the customer re-authorizes from the marketplace, then run "npm run bind".`
      );
    } else {
      run.manual.push(
        `${label}: authorize it for this customer in the new tenant.`
      );
    }
  }
  return "created";
}

async function restoreConnections({ dryRun }: { dryRun: boolean }) {
  const customers = readBackupFile<Customer[]>(customersFile);
  const connections = readBackupFile<Connection[]>(connectionsFile);
  const run: Run = { dryRun, manual: [] };
  const report = createReport();
  if (dryRun) console.log("Dry run: nothing will be created.\n");

  for (const customer of customers) {
    const label = `customer "${customer.name}"`;
    try {
      report.item(await restoreCustomer(customer, run), label);
    } catch (error) {
      report.error(label, error);
    }
  }

  for (const connection of connections) {
    let id: string | null;
    try {
      const result = await restoreConnection(connection, run);
      id = result.id;
      report.item(result.status, `connection "${connection.key}"`);
    } catch (error) {
      report.error(
        `connection "${connection.key}" (its customer records were skipped)`,
        error
      );
      continue;
    }
    for (const record of connection.customerConfigVariables.nodes) {
      const who = record.isTest ? "test credentials" : record.customer?.name;
      const label = `${connection.key} (${who})`;
      try {
        report.item(
          await restoreCustomerConnection(connection, id, record, label, run),
          label
        );
      } catch (error) {
        report.error(label, error);
      }
    }
  }

  report.finish();
  if (run.manual.length > 0) {
    console.log("\nStill needs a person:");
    for (const item of run.manual) console.log(`  - ${item}`);
  }
}

export default restoreConnections;
