/**
 * `npm run backup`: run against the old tenant. Writes
 * backups/customers.json (every customer) and backups/connections.json (every
 * reusable connection, with each customer's record and the test credentials).
 * Connection values and OAuth tokens are written in plain text, so both files
 * are readable only by you (mode 600). Nothing is printed but counts and names.
 */

import fs from "fs";
import { gql } from "graphql-request";
import { request } from "./client";
import {
  backupDirectory,
  Connection,
  connectionsFile,
  Customer,
  CustomerConnection,
  customersFile,
} from "./types";

const customersQuery = gql`
  query GetCustomers($cursor: String) {
    customers(isSystem: false, after: $cursor, first: 100) {
      nodes {
        id
        name
        description
        externalId
        labels
        allowEmbeddedDesigner
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

interface CustomersQueryResults {
  customers: {
    nodes: Customer[];
    pageInfo: { hasNextPage: boolean; endCursor: string };
  };
}

const connectionsQuery = gql`
  query GetConnections($cursor: String) {
    scopedConfigVariables(after: $cursor, first: 50) {
      nodes {
        id
        key
        stableKey
        description
        variableScope
        managedBy
        isTest
        treeLocation
        customer {
          id
        }
        defaultForComponent
        status
        meta
        refreshAt
        connection {
          key
          oauth2Type
          component {
            key
            public
          }
        }
        oAuthRedirectConfig {
          oAuthSuccessRedirectUri
          oAuthFailureRedirectUri
        }
        inputs {
          nodes {
            name
            type
            value
            meta
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

// Customer records are paged separately: nested under a connection, the list
// stops at 100 records.
const customerConnectionsQuery = gql`
  query GetCustomerConnections($stableKey: String!, $cursor: String) {
    customerConfigVariables(
      scopedConfigVariable_StableKey: $stableKey
      after: $cursor
      first: 100
    ) {
      nodes {
        id
        key
        isTest
        status
        meta
        refreshAt
        customer {
          id
          name
          externalId
        }
        inputs {
          nodes {
            name
            type
            value
            meta
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

interface CustomerConnectionsQueryResults {
  customerConfigVariables: {
    nodes: CustomerConnection[];
    pageInfo: { hasNextPage: boolean; endCursor: string };
  };
}

interface ConnectionsQueryResults {
  scopedConfigVariables: {
    nodes: (Omit<Connection, "customerConfigVariables" | "variableScope"> & {
      variableScope: string;
      isTest: boolean;
      treeLocation: string;
      customer: { id: string } | null;
    })[];
    pageInfo: { hasNextPage: boolean; endCursor: string };
  };
}

async function getCustomers() {
  const customers: Customer[] = [];
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await request<CustomersQueryResults>(
      customersQuery,
      { cursor }
    );
    customers.push(...response.customers.nodes);
    hasNextPage = response.customers.pageInfo.hasNextPage;
    cursor = response.customers.pageInfo.endCursor;
  } while (hasNextPage);
  return customers;
}

async function getCustomerConnections(stableKey: string) {
  const records: CustomerConnection[] = [];
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await request<CustomerConnectionsQueryResults>(
      customerConnectionsQuery,
      { stableKey, cursor }
    );
    records.push(...response.customerConfigVariables.nodes);
    hasNextPage = response.customerConfigVariables.pageInfo.hasNextPage;
    cursor = response.customerConfigVariables.pageInfo.endCursor;
  } while (hasNextPage);
  return records;
}

async function getConnections() {
  const connections: Connection[] = [];
  const userConnections: string[] = [];
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await request<ConnectionsQueryResults>(
      connectionsQuery,
      { cursor }
    );
    for (const node of response.scopedConfigVariables.nodes) {
      const { isTest, treeLocation, customer, variableScope, ...connection } =
        node;
      // This list also returns records that are not reusable connections:
      // per-customer and test records, child records, connections Prismatic
      // manages, and build-only connections with no component. Skip them, as
      // scripts/sync-reusable-connections does.
      if (
        isTest ||
        treeLocation !== "ROOT" ||
        customer ||
        connection.managedBy === "SYSTEM" ||
        !connection.connection
      ) {
        continue;
      }
      // A user connection's values belong to individual users, who are not
      // part of this backup.
      if (variableScope !== "ORG" && variableScope !== "CUSTOMER") {
        userConnections.push(connection.key);
        continue;
      }
      connections.push({
        ...connection,
        variableScope,
        customerConfigVariables: {
          nodes: await getCustomerConnections(connection.stableKey),
        },
      });
    }
    hasNextPage = response.scopedConfigVariables.pageInfo.hasNextPage;
    cursor = response.scopedConfigVariables.pageInfo.endCursor;
  } while (hasNextPage);
  if (userConnections.length > 0) {
    console.warn(
      `Not backed up, create these user connections in the new tenant by hand: ${userConnections.join(", ")}`
    );
  }
  return connections;
}

async function exportConnections() {
  if (!fs.existsSync(backupDirectory)) {
    fs.mkdirSync(backupDirectory);
  }

  const customers = await getCustomers();
  fs.writeFileSync(customersFile, JSON.stringify(customers, null, 2), {
    mode: 0o600,
  });
  // Customers are matched by external ID, or by name when they have none.
  const withoutExternalId = customers.filter((c) => !c.externalId);
  if (withoutExternalId.length > 0) {
    console.warn(
      `${withoutExternalId.length} customers have no external ID and are matched by name. Two customers with the same name and no external ID cannot be told apart.`
    );
  }

  // Connection inputs, and OAuth tokens in each connection's meta, are returned in
  // cleartext. Treat this file as a credential.
  const connections = await getConnections();
  fs.writeFileSync(connectionsFile, JSON.stringify(connections, null, 2), {
    mode: 0o600,
  });

  const records = connections.reduce(
    (acc, c) => acc + c.customerConfigVariables.nodes.length,
    0
  );
  console.log(
    `Backed up ${customers.length} customers, ${connections.length} connections and ${records} customer connection records.`
  );
}

export default exportConnections;
