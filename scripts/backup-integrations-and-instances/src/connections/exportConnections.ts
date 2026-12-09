import fs from "fs";
import path from "path";
import { gql } from "graphql-request";
import client from "../client";
import {
  backupDirectory,
  Connection,
  connectionsFile,
  Customer,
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
        customerConfigVariables {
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
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

interface ConnectionsQueryResults {
  scopedConfigVariables: {
    nodes: Connection[];
    pageInfo: { hasNextPage: boolean; endCursor: string };
  };
}

async function getCustomers() {
  const customers: Customer[] = [];
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await client.request<CustomersQueryResults>(
      customersQuery,
      { cursor }
    );
    customers.push(...response.customers.nodes);
    hasNextPage = response.customers.pageInfo.hasNextPage;
    cursor = response.customers.pageInfo.endCursor;
  } while (hasNextPage);
  return customers;
}

async function getConnections() {
  const connections: Connection[] = [];
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await client.request<ConnectionsQueryResults>(
      connectionsQuery,
      { cursor }
    );
    connections.push(...response.scopedConfigVariables.nodes);
    hasNextPage = response.scopedConfigVariables.pageInfo.hasNextPage;
    cursor = response.scopedConfigVariables.pageInfo.endCursor;
  } while (hasNextPage);
  // System-managed connections belong to the platform, not to you.
  return connections.filter((c) => c.managedBy !== "SYSTEM");
}

const instanceConnectionsQuery = gql`
  query GetInstanceConnections($cursor: String) {
    instances(isSystem: false, after: $cursor, first: 50) {
      nodes {
        id
        configVariables {
          nodes {
            requiredConfigVariable {
              key
              scopedConfigVariable {
                stableKey
              }
            }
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

interface InstanceConnectionsQueryResults {
  instances: {
    nodes: {
      id: string;
      configVariables: {
        nodes: {
          requiredConfigVariable: {
            key: string;
            scopedConfigVariable: { stableKey: string } | null;
          };
        }[];
      };
    }[];
    pageInfo: { hasNextPage: boolean; endCursor: string };
  };
}

/**
 * The instance backups list each connection's inputs, including connections the
 * instance only references (organization-wide, organization-activated customer and
 * customer-activated connections). restoreData() would send those inputs to
 * createInstance, which refuses them: "Inputs for variable <key> are managed by a
 * Scoped Config Variable and cannot be directly updated." Left out, organization-
 * managed connections bind by stable key on their own, and `connections:bind`
 * binds customer-activated ones. The removed entries are kept, per integration, in
 * connection-references.json.
 */
async function removeConnectionReferences() {
  const references = new Map<string, Set<string>>();
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await client.request<InstanceConnectionsQueryResults>(
      instanceConnectionsQuery,
      { cursor }
    );
    for (const instance of response.instances.nodes) {
      const keys = instance.configVariables.nodes
        .filter((cv) => cv.requiredConfigVariable.scopedConfigVariable)
        .map((cv) => cv.requiredConfigVariable.key);
      if (keys.length > 0) references.set(instance.id, new Set(keys));
    }
    hasNextPage = response.instances.pageInfo.hasNextPage;
    cursor = response.instances.pageInfo.endCursor;
  } while (hasNextPage);

  let removed = 0;
  const integrationDirectories = fs
    .readdirSync(backupDirectory, { withFileTypes: true })
    .filter((f) => f.isDirectory());
  if (integrationDirectories.length === 0) {
    console.warn(
      'No integration backups found. Run "npm run backup" first, then this again.'
    );
    return;
  }
  for (const integration of integrationDirectories) {
    const integrationDirectory = path.join(backupDirectory, integration.name);
    const instancesDirectory = path.join(integrationDirectory, "instances");
    if (!fs.existsSync(instancesDirectory)) continue;
    const kept: Record<string, unknown[]> = {};
    for (const instanceFile of fs.readdirSync(instancesDirectory)) {
      const filePath = path.join(instancesDirectory, instanceFile);
      const instance = JSON.parse(fs.readFileSync(filePath).toString());
      const keys = references.get(instance.id);
      if (!keys) continue;
      const nodes = instance.configVariables.nodes as {
        requiredConfigVariable: { key: string };
      }[];
      const referenced = nodes.filter((cv) =>
        keys.has(cv.requiredConfigVariable.key)
      );
      if (referenced.length === 0) continue;
      instance.configVariables.nodes = nodes.filter(
        (cv) => !keys.has(cv.requiredConfigVariable.key)
      );
      fs.writeFileSync(filePath, JSON.stringify(instance, null, 2));
      kept[instance.id] = referenced;
      removed += referenced.length;
    }
    if (Object.keys(kept).length > 0) {
      fs.writeFileSync(
        path.join(integrationDirectory, "connection-references.json"),
        JSON.stringify(kept, null, 2),
        { mode: 0o600 }
      );
    }
  }
  console.log(
    `Removed ${removed} organization connection references from the instance backups.`
  );
}

async function exportConnections() {
  if (!fs.existsSync(backupDirectory)) {
    fs.mkdirSync(backupDirectory);
  }

  const customers = await getCustomers();
  fs.writeFileSync(customersFile, JSON.stringify(customers, null, 2), {
    mode: 0o600,
  });
  // restoreData() finds each instance's customer by external ID.
  const withoutExternalId = customers.filter((c) => !c.externalId);
  if (withoutExternalId.length > 0) {
    console.warn(
      `These customers have no external ID, and "npm run restore" stops at their first instance. Give each one an external ID in this tenant, then back up again: ${withoutExternalId.map((c) => c.name).join(", ")}`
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

  await removeConnectionReferences();
}

export default exportConnections;
