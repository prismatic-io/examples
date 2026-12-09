import { gql } from "graphql-request";

interface GraphQLError {
  field: string;
  messages: string[];
}

export interface TargetVersion {
  id: string;
  versionNumber: number;
  requiredConfigVariables: {
    nodes: {
      key: string;
      dataType: string;
      scopedConfigVariable: {
        id: string;
        key: string;
        stableKey: string;
        variableScope: string;
        managedBy: string;
        connection: { oauth2Type: string | null };
        inputs: { nodes: { name: string; value: string }[] };
      } | null;
    }[];
  };
}

export interface GetIntegrationResult {
  integration: {
    id: string;
    name: string;
    versionSequenceId: string;
    versionAt: TargetVersion | null;
  };
}

export const GET_INTEGRATION = gql`
  query getIntegration(
    $integrationId: ID!
    $latestAvailable: Boolean
    $versionNumber: Int
  ) {
    integration(id: $integrationId) {
      id
      name
      versionSequenceId
      versionAt(
        latestAvailable: $latestAvailable
        versionNumber: $versionNumber
      ) {
        id
        versionNumber
        requiredConfigVariables {
          nodes {
            key
            dataType
            scopedConfigVariable {
              id
              key
              stableKey
              variableScope
              managedBy
              connection {
                oauth2Type
              }
              inputs {
                nodes {
                  name
                  value
                }
              }
            }
          }
        }
      }
    }
  }
`;

export interface InstanceConfigVariable {
  id: string;
  status: string | null;
  refreshAt: string | null;
  /** A JSON string. For OAuth 2.0 connections it contains the access and refresh tokens. Never log it. */
  meta: string | null;
  requiredConfigVariable: { key: string; dataType: string };
  customerConfigVariable: { id: string } | null;
  inputs: { nodes: { name: string; type: string; value: string }[] };
}

export interface Instance {
  id: string;
  name: string;
  enabled: boolean;
  customer: { id: string; name: string; externalId: string | null };
  integration: { id: string; versionNumber: number };
  configVariables: { nodes: InstanceConfigVariable[] };
}

export interface GetInstancesResult {
  instances: {
    nodes: Instance[];
    pageInfo: { endCursor: string; hasNextPage: boolean };
  };
}

const INSTANCE_CONNECTION_FIELDS = gql`
  fragment InstanceConnectionFields on Instance {
    configVariables {
      nodes {
        id
        status
        refreshAt
        meta
        requiredConfigVariable {
          key
          dataType
        }
        customerConfigVariable {
          id
        }
        inputs {
          nodes {
            name
            type
            value
          }
        }
      }
    }
  }
`;

export const GET_INSTANCES = gql`
  query getInstances($versionSequenceId: UUID!, $startCursor: String) {
    instances(
      integration_VersionSequenceId: $versionSequenceId
      isSystem: false
      after: $startCursor
      sortBy: [
        { field: CUSTOMER, direction: ASC }
        { field: CREATED_AT, direction: ASC }
      ]
    ) {
      nodes {
        id
        name
        enabled
        customer {
          id
          name
          externalId
        }
        integration {
          id
          versionNumber
        }
        ...InstanceConnectionFields
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
  ${INSTANCE_CONNECTION_FIELDS}
`;

export interface GetInstanceConnectionsResult {
  instance: Pick<Instance, "configVariables">;
}

/** Re-read an instance's connection values immediately before migrating it */
export const GET_INSTANCE_CONNECTIONS = gql`
  query getInstanceConnections($instanceId: ID!) {
    instance(id: $instanceId) {
      ...InstanceConnectionFields
    }
  }
  ${INSTANCE_CONNECTION_FIELDS}
`;

export interface CustomerConnection {
  id: string;
  key: string | null;
  status: string | null;
}

export interface GetCustomerConnectionsResult {
  customerConfigVariables: { nodes: CustomerConnection[] };
}

export const GET_CUSTOMER_CONNECTIONS = gql`
  query getCustomerConnections($customerId: ID!, $stableKey: String!) {
    customerConfigVariables(
      customer: $customerId
      scopedConfigVariable_StableKey: $stableKey
      isTest: false
    ) {
      nodes {
        id
        key
        status
      }
    }
  }
`;

export interface CreateCustomerConnectionResult {
  createCustomerConfigVariable: {
    customerConfigVariable: { id: string } | null;
    errors: GraphQLError[];
  };
}

export const CREATE_CUSTOMER_CONNECTION = gql`
  mutation createCustomerConnection(
    $reusableConnectionId: ID!
    $customerId: ID!
    $key: String!
    $inputs: [InputExpression]
  ) {
    createCustomerConfigVariable(
      input: {
        scopedConfigVariable: $reusableConnectionId
        customer: $customerId
        key: $key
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

export interface SetCustomerConnectionTokensResult {
  updateCustomerOAuth2Connection: {
    customerConfigVariable: { id: string; status: string } | null;
    errors: GraphQLError[];
  };
}

export const SET_CUSTOMER_CONNECTION_TOKENS = gql`
  mutation setCustomerConnectionTokens(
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
      customerConfigVariable {
        id
        status
      }
      errors {
        field
        messages
      }
    }
  }
`;

export interface UpdateInstanceVersionResult {
  updateInstance: {
    instance: { id: string } | null;
    errors: GraphQLError[];
  };
}

export const UPDATE_INSTANCE_VERSION = gql`
  mutation updateInstanceVersion($instanceId: ID!, $versionId: ID!) {
    updateInstance(input: { id: $instanceId, integration: $versionId }) {
      instance {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;

export interface SetInstanceConnectionResult {
  updateInstanceConfigVariables: {
    instance: { id: string } | null;
    errors: GraphQLError[];
  };
}

export const SET_INSTANCE_CONNECTION = gql`
  mutation setInstanceConnection(
    $instanceId: ID!
    $key: String!
    $customerConnectionId: ID!
  ) {
    updateInstanceConfigVariables(
      input: {
        id: $instanceId
        configVariables: [
          { key: $key, customerConfigVariableId: $customerConnectionId }
        ]
      }
    ) {
      instance {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;

export interface DeployInstanceResult {
  deployInstance: {
    instance: { id: string } | null;
    errors: GraphQLError[];
  };
}

export const DEPLOY_INSTANCE = gql`
  mutation deployInstance($instanceId: ID!) {
    deployInstance(input: { id: $instanceId }) {
      instance {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;

// The queries below are used only to roll an instance back when its migration fails

export interface DeleteCustomerConnectionResult {
  deleteCustomerConfigVariable: {
    errors: GraphQLError[];
  };
}

export const DELETE_CUSTOMER_CONNECTION = gql`
  mutation deleteCustomerConnection($id: ID!) {
    deleteCustomerConfigVariable(input: { id: $id }) {
      errors {
        field
        messages
      }
    }
  }
`;

export interface GetInstanceConnectionResult {
  instance: {
    configVariables: {
      nodes: { id: string; requiredConfigVariable: { key: string } }[];
    };
  };
}

export const GET_INSTANCE_CONNECTION = gql`
  query getInstanceConnection($instanceId: ID!) {
    instance(id: $instanceId) {
      configVariables {
        nodes {
          id
          requiredConfigVariable {
            key
          }
        }
      }
    }
  }
`;

export interface RestoreInstanceConnectionInputsResult {
  updateInstanceConfigVariables: {
    instance: { id: string } | null;
    errors: GraphQLError[];
  };
}

export const RESTORE_INSTANCE_CONNECTION_INPUTS = gql`
  mutation restoreInstanceConnectionInputs(
    $instanceId: ID!
    $key: String!
    $values: JSONString!
  ) {
    updateInstanceConfigVariables(
      input: {
        id: $instanceId
        configVariables: [{ key: $key, values: $values }]
      }
    ) {
      instance {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;

export interface RestoreInstanceConnectionTokensResult {
  updateOAuth2Connection: {
    instanceConfigVariable: { id: string } | null;
    errors: GraphQLError[];
  };
}

export const RESTORE_INSTANCE_CONNECTION_TOKENS = gql`
  mutation restoreInstanceConnectionTokens(
    $id: ID!
    $accessToken: String!
    $refreshToken: String
    $tokenType: String
    $expiresIn: Int
    $refreshAt: DateTime
    $context: String
    $additionalTokenFields: String
  ) {
    updateOAuth2Connection(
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
      instanceConfigVariable {
        id
      }
      errors {
        field
        messages
      }
    }
  }
`;
