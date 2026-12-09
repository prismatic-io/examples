import fs from "fs";
import { gql } from "graphql-request";
import client from "../client";
import {
  Connection,
  connectionsFile,
  Customer,
  CustomerConnection,
  customersFile,
  Input,
  MutationErrors,
  throwOnErrors,
  tokenFromMeta,
} from "./types";

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

const findCustomerQuery = gql`
  query FindCustomer($externalId: String, $name: String) {
    customers(externalId: $externalId, name: $name, first: 5) {
      nodes {
        id
        name
        externalId
      }
    }
  }
`;

interface FindCustomerResponse {
  customers: { nodes: { id: string; name: string; externalId: string }[] };
}

const createCustomerMutation = gql`
  mutation CreateCustomer(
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
      customer {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;

interface CreateCustomerResponse {
  createCustomer: MutationErrors & { customer: { id: string } };
}

async function findCustomer(customer: {
  name: string;
  externalId: string | null;
}) {
  const response = await client.request<FindCustomerResponse>(
    findCustomerQuery,
    customer.externalId
      ? { externalId: customer.externalId }
      : { name: customer.name }
  );
  return response.customers.nodes[0]?.id;
}

/** Create each customer that does not exist yet. Customers are matched by external ID. */
async function restoreCustomers(customers: Customer[]) {
  let created = 0;
  for (const customer of customers) {
    if (await findCustomer(customer)) continue;
    const response = await client.request<CreateCustomerResponse>(
      createCustomerMutation,
      {
        name: customer.name,
        description: customer.description,
        externalId: customer.externalId,
        labels: customer.labels,
        allowEmbeddedDesigner: customer.allowEmbeddedDesigner,
      }
    );
    throwOnErrors(`Create customer "${customer.name}"`, response.createCustomer);
    created++;
  }
  console.log(
    `Customers: ${created} created, ${customers.length - created} already existed.`
  );
}

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

const findComponentConnectionsQuery = gql`
  query FindComponentConnections($key: String!, $public: Boolean) {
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

interface FindComponentConnectionsResponse {
  components: {
    nodes: { connections: { nodes: { id: string; key: string }[] } }[];
  };
}

const findConnectionQuery = gql`
  query FindConnection($stableKey: String!) {
    scopedConfigVariables(stableKey: $stableKey, first: 5) {
      nodes {
        id
      }
    }
  }
`;

interface FindConnectionResponse {
  scopedConfigVariables: { nodes: { id: string }[] };
}

const createConnectionMutation = gql`
  mutation CreateConnection(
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

interface CreateConnectionResponse {
  createScopedConfigVariable: MutationErrors & {
    scopedConfigVariable: { id: string };
  };
}

// defaultForComponent cannot be set when the connection is created.
const setDefaultForComponentMutation = gql`
  mutation SetDefaultForComponent($id: ID!) {
    updateScopedConfigVariable(input: { id: $id, defaultForComponent: true }) {
      errors {
        field
        messages
      }
    }
  }
`;

const importConnectionTokenMutation = gql`
  mutation ImportConnectionToken(
    $id: ID!
    $additionalTokenFields: String
    $refreshAt: DateTime
  ) {
    updateScopedOAuth2Connection(
      input: {
        id: $id
        status: "active"
        tokenType: "bearer"
        additionalTokenFields: $additionalTokenFields
        refreshAt: $refreshAt
      }
    ) {
      errors {
        field
        messages
      }
    }
  }
`;

/** Inputs are read back with an uppercase type ("VALUE") and written lowercase. */
function toInputExpressions(inputs: Input[]) {
  return inputs.map((input) => ({
    name: input.name,
    type: input.type.toLowerCase(),
    value: input.value ?? "",
    meta: input.meta,
  }));
}

async function findComponentConnectionId(connection: Connection) {
  if (!connection.connection) return null;
  const { component, key } = connection.connection;
  const response = await client.request<FindComponentConnectionsResponse>(
    findComponentConnectionsQuery,
    { key: component.key, public: component.public }
  );
  return (
    response.components.nodes[0]?.connections.nodes.find((c) => c.key === key)
      ?.id ?? null
  );
}

async function restoreConnection(connection: Connection, manual: string[]) {
  const existing = await client.request<FindConnectionResponse>(
    findConnectionQuery,
    { stableKey: connection.stableKey }
  );
  if (existing.scopedConfigVariables.nodes[0]) {
    return { id: existing.scopedConfigVariables.nodes[0].id, created: false };
  }

  const componentConnectionId = await findComponentConnectionId(connection);
  if (!componentConnectionId) {
    throw new Error(
      `Connection "${connection.key}": component "${connection.connection?.component.key}" is not published in this tenant, or has no connection "${connection.connection?.key}". Publish your custom components first.`
    );
  }

  const response = await client.request<CreateConnectionResponse>(
    createConnectionMutation,
    {
      key: connection.key,
      stableKey: connection.stableKey,
      description: connection.description,
      variableScope: connection.variableScope.toLowerCase(),
      managedBy: connection.managedBy?.toLowerCase() ?? null,
      connection: componentConnectionId,
      inputs: toInputExpressions(connection.inputs.nodes),
      oAuthRedirectConfig: connection.oAuthRedirectConfig,
    }
  );
  throwOnErrors(
    `Create connection "${connection.key}"`,
    response.createScopedConfigVariable
  );
  const { id } = response.createScopedConfigVariable.scopedConfigVariable;

  if (connection.defaultForComponent) {
    const update = await client.request<{
      updateScopedConfigVariable: MutationErrors;
    }>(setDefaultForComponentMutation, { id });
    throwOnErrors(
      `Mark "${connection.key}" as the component default`,
      update.updateScopedConfigVariable
    );
  }

  // An organization-wide OAuth connection: carry its token so nobody re-authorizes.
  if (connection.variableScope === "ORG" && connection.connection?.oauth2Type) {
    const token = tokenFromMeta(connection.meta);
    if (token) {
      const update = await client.request<{
        updateScopedOAuth2Connection: MutationErrors;
      }>(importConnectionTokenMutation, {
        id,
        additionalTokenFields: JSON.stringify(token),
        refreshAt: connection.refreshAt,
      });
      throwOnErrors(
        `Import the OAuth token of "${connection.key}"`,
        update.updateScopedOAuth2Connection
      );
    } else {
      manual.push(
        `${connection.key}: never authorized in the old tenant. Authorize it in the new tenant.`
      );
    }
  }

  return { id, created: true };
}

// ---------------------------------------------------------------------------
// Customer connection records
// ---------------------------------------------------------------------------

const findCustomerConnectionQuery = gql`
  query FindCustomerConnection($stableKey: String!, $customer: ID) {
    customerConfigVariables(
      scopedConfigVariable_StableKey: $stableKey
      customer: $customer
      first: 20
    ) {
      nodes {
        id
        isTest
        customer {
          id
        }
      }
    }
  }
`;

interface FindCustomerConnectionResponse {
  customerConfigVariables: {
    nodes: { id: string; isTest: boolean; customer: { id: string } | null }[];
  };
}

const createCustomerConnectionMutation = gql`
  mutation CreateCustomerConnection(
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

interface CreateCustomerConnectionResponse {
  createCustomerConfigVariable: MutationErrors & {
    customerConfigVariable: { id: string };
  };
}

const importCustomerConnectionTokenMutation = gql`
  mutation ImportCustomerConnectionToken(
    $id: ID!
    $additionalTokenFields: String
    $refreshAt: DateTime
  ) {
    updateCustomerOAuth2Connection(
      input: {
        id: $id
        status: "active"
        tokenType: "bearer"
        additionalTokenFields: $additionalTokenFields
        refreshAt: $refreshAt
      }
    ) {
      errors {
        field
        messages
      }
    }
  }
`;

async function restoreCustomerConnection(
  connection: Connection,
  connectionId: string,
  record: CustomerConnection,
  manual: string[]
) {
  const who = record.isTest ? "test credentials" : record.customer?.name;
  const label = `${connection.key} (${who})`;
  const customerId = record.customer
    ? await findCustomer(record.customer)
    : null;
  if (record.customer && !customerId) {
    manual.push(`${label}: customer not found in this tenant. Skipped.`);
    return false;
  }
  if (
    connection.connection?.oauth2Type &&
    connection.managedBy === "CUSTOMER" &&
    !record.isTest &&
    record.status !== "ACTIVE"
  ) {
    manual.push(
      `${label}: never authorized in the old tenant. Skipped; the customer activates it from the marketplace.`
    );
    return false;
  }

  const existing = await client.request<FindCustomerConnectionResponse>(
    findCustomerConnectionQuery,
    { stableKey: connection.stableKey, customer: customerId }
  );
  const match = existing.customerConfigVariables.nodes.find((r) =>
    record.isTest ? r.isTest && !r.customer : r.customer?.id === customerId
  );
  if (match) return false;

  const response = await client.request<CreateCustomerConnectionResponse>(
    createCustomerConnectionMutation,
    {
      scopedConfigVariable: connectionId,
      customer: customerId,
      key: record.key,
      isTest: record.isTest,
      inputs: toInputExpressions(record.inputs.nodes),
    }
  );
  throwOnErrors(`Create ${label}`, response.createCustomerConfigVariable);
  const { id } = response.createCustomerConfigVariable.customerConfigVariable;

  if (connection.connection?.oauth2Type) {
    // A customer's OAuth token is returned only to users of that customer, so the
    // backup holds a token for test credentials only.
    const token = tokenFromMeta(record.meta);
    if (token) {
      const update = await client.request<{
        updateCustomerOAuth2Connection: MutationErrors;
      }>(importCustomerConnectionTokenMutation, {
        id,
        additionalTokenFields: JSON.stringify(token),
        refreshAt: record.refreshAt,
      });
      throwOnErrors(
        `Import the OAuth token of ${label}`,
        update.updateCustomerOAuth2Connection
      );
    } else if (connection.managedBy === "CUSTOMER") {
      manual.push(
        `${label}: the customer re-authorizes from the marketplace, then run "npm run connections:bind".`
      );
    } else {
      manual.push(`${label}: authorize it for this customer in the new tenant.`);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------

async function restoreConnections() {
  const customers: Customer[] = JSON.parse(
    fs.readFileSync(customersFile).toString()
  );
  const connections: Connection[] = JSON.parse(
    fs.readFileSync(connectionsFile).toString()
  );
  const manual: string[] = [];

  await restoreCustomers(customers);

  let createdConnections = 0;
  let createdRecords = 0;
  for (const connection of connections) {
    const { id, created } = await restoreConnection(connection, manual);
    if (created) createdConnections++;
    for (const record of connection.customerConfigVariables.nodes) {
      if (await restoreCustomerConnection(connection, id, record, manual)) {
        createdRecords++;
      }
    }
  }
  console.log(
    `Connections: ${createdConnections} created, ${connections.length - createdConnections} already existed. Customer records: ${createdRecords} created.`
  );

  if (manual.length > 0) {
    console.log("\nStill needs a person:");
    for (const item of manual) console.log(`  - ${item}`);
  }
}

export default restoreConnections;
