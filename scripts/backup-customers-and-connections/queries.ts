/**
 * Lookups and instance actions that both `npm run restore` and `npm run bind`
 * use.
 */

import { gql } from "graphql-request";
import { errorText, MutationErrors, request } from "./client";

// Customers

const findCustomerQuery = gql`
  query findCustomer($externalId: String, $name: String) {
    customers(externalId: $externalId, name: $name, first: 20) {
      nodes {
        id
        name
        externalId
      }
    }
  }
`;

/**
 * Find a customer in this tenant by external ID, or by name if it has none.
 * Returns its ID, or undefined if there is no exact match.
 */
export async function findCustomer(customer: {
  name: string;
  externalId: string | null;
}) {
  const response = await request<{
    customers: {
      nodes: { id: string; name: string; externalId: string | null }[];
    };
  }>(
    findCustomerQuery,
    customer.externalId
      ? { externalId: customer.externalId }
      : { name: customer.name }
  );
  const match = response.customers.nodes.find((c) =>
    customer.externalId
      ? c.externalId === customer.externalId
      : c.name === customer.name
  );
  return match?.id;
}

// Customer connections

const listCustomerConnectionsQuery = gql`
  query listCustomerConnections($stableKey: String!, $customerId: ID) {
    customerConfigVariables(
      scopedConfigVariable_StableKey: $stableKey
      customer: $customerId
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

export interface CustomerConnectionRecord {
  id: string;
  isTest: boolean;
  customer: { id: string } | null;
}

/**
 * The records of a connection (by its stable key) that this tenant already has:
 * one customer's records, or every record when customerId is null.
 */
export async function listCustomerConnections(
  stableKey: string,
  customerId: string | null
) {
  const response = await request<{
    customerConfigVariables: { nodes: CustomerConnectionRecord[] };
  }>(listCustomerConnectionsQuery, { stableKey, customerId });
  return response.customerConfigVariables.nodes;
}

/**
 * A customer's own record of a customer-activated connection (not the test
 * credentials), which an instance of that customer binds to.
 */
export async function findCustomerRecord(
  stableKey: string,
  customerId: string
) {
  const records = await listCustomerConnections(stableKey, customerId);
  return records.find((r) => !r.isTest && r.customer?.id === customerId);
}

// Instances

const connectionStatusQuery = gql`
  query connectionStatus($instanceId: ID!) {
    instance(id: $instanceId) {
      configVariables {
        nodes {
          status
          requiredConfigVariable {
            key
            dataType
          }
        }
      }
    }
  }
`;

/** The keys of an instance's connections that are not authorized (not ACTIVE). */
export async function getUnauthorizedConnections(instanceId: string) {
  const response = await request<{
    instance: {
      configVariables: {
        nodes: {
          status: string | null;
          requiredConfigVariable: { key: string; dataType: string };
        }[];
      };
    };
  }>(connectionStatusQuery, { instanceId });
  return response.instance.configVariables.nodes
    .filter(
      (cv) =>
        cv.requiredConfigVariable.dataType === "CONNECTION" &&
        cv.status !== "ACTIVE"
    )
    .map((cv) => cv.requiredConfigVariable.key);
}

const deployInstanceMutation = gql`
  mutation deployInstance($instanceId: ID!) {
    deployInstance(input: { id: $instanceId }) {
      errors {
        field
        messages
      }
    }
  }
`;

const disableInstanceMutation = gql`
  mutation disableInstance($instanceId: ID!) {
    updateInstance(
      input: { id: $instanceId, enabled: false, preserveDeployState: true }
    ) {
      errors {
        field
        messages
      }
    }
  }
`;

/**
 * Deploy an instance. Deploying enables it, so an instance that was disabled is
 * disabled again right after.
 */
export async function deploy(instanceId: string, enabled: boolean) {
  const deployed = await request<{ deployInstance: MutationErrors }>(
    deployInstanceMutation,
    { instanceId }
  );
  if (deployed.deployInstance.errors.length > 0) {
    throw new Error(
      `Deploy failed: ${errorText(deployed.deployInstance)}. Run "npm run bind" to try again.`
    );
  }
  if (!enabled) {
    const disabled = await request<{ updateInstance: MutationErrors }>(
      disableInstanceMutation,
      { instanceId }
    );
    if (disabled.updateInstance.errors.length > 0) {
      throw new Error(
        `Deployed, but disabling failed: ${errorText(disabled.updateInstance)}. Disable it by hand.`
      );
    }
  }
}
