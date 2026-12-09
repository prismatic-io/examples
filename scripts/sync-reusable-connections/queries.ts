import { gql, type GraphQLClient } from "graphql-request";
import type { InputExpression } from "./definitions";

interface MutationErrors {
  errors: { field: string; messages: string[] }[];
}

const throwOnErrors = (action: string, result: MutationErrors) => {
  if (result.errors.length) {
    const details = result.errors
      .map(({ field, messages }) => `${field}: ${messages.join(" ")}`)
      .join("; ");
    throw new Error(`${action} failed: ${details}`);
  }
};

export interface ExistingConnection {
  id: string;
  key: string;
  stableKey: string;
  description: string | null;
  variableScope: string;
  managedBy: string;
  isTest: boolean;
  treeLocation: string;
  customer: { id: string } | null;
  connection: {
    key: string;
    component: { key: string; public: boolean };
  } | null;
  inputs: { nodes: { name: string; meta: string | null }[] };
}

// Input values are intentionally not requested. This script never reads
// credentials back from Prismatic.
const CONNECTION_FIELDS = `
  id
  key
  stableKey
  description
  variableScope
  managedBy
  isTest
  treeLocation
  customer { id }
  connection {
    key
    component { key public }
  }
  inputs { nodes { name meta } }
`;

/** Look up a reusable connection by its stable key. */
export const getConnectionByStableKey = async (
  client: GraphQLClient,
  stableKey: string,
): Promise<ExistingConnection | undefined> => {
  const result = await client.request<{
    scopedConfigVariables: { nodes: ExistingConnection[] };
  }>(
    gql`
      query getConnection($stableKey: String!) {
        scopedConfigVariables(stableKey: $stableKey) {
          nodes { ${CONNECTION_FIELDS} }
        }
      }
    `,
    { stableKey },
  );
  return result.scopedConfigVariables.nodes[0];
};

/** List every reusable connection in the tenant. */
export const listConnections = async (
  client: GraphQLClient,
): Promise<ExistingConnection[]> => {
  const connections: ExistingConnection[] = [];
  let after: string | null = null;
  while (true) {
    const result: {
      scopedConfigVariables: {
        nodes: ExistingConnection[];
        pageInfo: { hasNextPage: boolean; endCursor: string };
      };
    } = await client.request(
      gql`
        query listConnections($after: String) {
          scopedConfigVariables(after: $after, first: 100, isTest: false) {
            nodes { ${CONNECTION_FIELDS} }
            pageInfo { hasNextPage endCursor }
          }
        }
      `,
      { after },
    );
    connections.push(...result.scopedConfigVariables.nodes);
    if (!result.scopedConfigVariables.pageInfo.hasNextPage) {
      return connections;
    }
    after = result.scopedConfigVariables.pageInfo.endCursor;
  }
};

/**
 * Find the ID of a component's connection in this tenant. Connection IDs differ
 * between tenants, so the script looks them up by component and connection key.
 * The latest version of the component is used.
 */
export const getComponentConnectionId = async (
  client: GraphQLClient,
  component: { key: string; public: boolean },
  connectionKey: string,
): Promise<string> => {
  const result = await client.request<{
    components: {
      nodes: { connections: { nodes: { id: string; key: string }[] } }[];
    };
  }>(
    gql`
      query getComponentConnection(
        $componentKey: String!
        $public: Boolean!
        $connectionKey: String!
      ) {
        components(key: $componentKey, public: $public) {
          nodes {
            connections(key: $connectionKey) {
              nodes {
                id
                key
              }
            }
          }
        }
      }
    `,
    { componentKey: component.key, public: component.public, connectionKey },
  );
  const [match] = result.components.nodes;
  if (!match) {
    throw new Error(
      `Component "${component.key}" (public: ${component.public}) was not found. Publish it to this tenant first.`,
    );
  }
  const [connection] = match.connections.nodes;
  if (!connection) {
    throw new Error(
      `Component "${component.key}" has no connection with key "${connectionKey}".`,
    );
  }
  return connection.id;
};

export const createConnection = async (
  client: GraphQLClient,
  input: {
    connection: string;
    key: string;
    stableKey: string;
    description?: string;
    variableScope: string;
    managedBy: string;
    inputs: InputExpression[];
  },
): Promise<string> => {
  const result = await client.request<{
    createScopedConfigVariable: MutationErrors & {
      scopedConfigVariable: { id: string } | null;
    };
  }>(
    gql`
      mutation createConnection($input: CreateScopedConfigVariableInput!) {
        createScopedConfigVariable(input: $input) {
          scopedConfigVariable {
            id
          }
          errors {
            field
            messages
          }
        }
      }
    `,
    { input },
  );
  throwOnErrors(
    `Creating ${input.stableKey}`,
    result.createScopedConfigVariable,
  );
  return result.createScopedConfigVariable.scopedConfigVariable!.id;
};

export const updateConnection = async (
  client: GraphQLClient,
  input: {
    id: string;
    key: string;
    description?: string;
    inputs: InputExpression[];
    redeploy: boolean;
  },
): Promise<void> => {
  const result = await client.request<{
    updateScopedConfigVariable: MutationErrors;
  }>(
    gql`
      mutation updateConnection($input: UpdateScopedConfigVariableInput!) {
        updateScopedConfigVariable(input: $input) {
          errors {
            field
            messages
          }
        }
      }
    `,
    { input },
  );
  throwOnErrors(`Updating ${input.id}`, result.updateScopedConfigVariable);
};
