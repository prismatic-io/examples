import { gql } from "graphql-request";
import client from "../client";
import { MutationErrors, throwOnErrors } from "./types";

// An instance that uses a customer-activated connection does not pick up the
// customer's record by itself: the instance config variable has to name it, or the
// deploy fails with "Instance Config Variable '<key>' is missing a Customer Config
// Variable." Run this after `npm run restore`, and again after customers re-authorize.

const instancesQuery = gql`
  query GetInstances($cursor: String) {
    instances(isSystem: false, after: $cursor, first: 50) {
      nodes {
        id
        name
        lastDeployedAt
        customer {
          id
        }
        configVariables {
          nodes {
            requiredConfigVariable {
              key
              scopedConfigVariable {
                stableKey
                managedBy
              }
            }
            customerConfigVariable {
              id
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

interface Instance {
  id: string;
  name: string;
  lastDeployedAt: string | null;
  customer: { id: string };
  configVariables: {
    nodes: {
      requiredConfigVariable: {
        key: string;
        scopedConfigVariable: { stableKey: string; managedBy: string } | null;
      };
      customerConfigVariable: { id: string } | null;
    }[];
  };
}

interface InstancesQueryResults {
  instances: {
    nodes: Instance[];
    pageInfo: { hasNextPage: boolean; endCursor: string };
  };
}

const findCustomerConnectionQuery = gql`
  query FindCustomerConnection($stableKey: String!, $customer: ID!) {
    customerConfigVariables(
      scopedConfigVariable_StableKey: $stableKey
      customer: $customer
      first: 5
    ) {
      nodes {
        id
        status
        isTest
      }
    }
  }
`;

interface FindCustomerConnectionResponse {
  customerConfigVariables: {
    nodes: { id: string; status: string | null; isTest: boolean }[];
  };
}

const updateInstanceConfigVariablesMutation = gql`
  mutation BindCustomerConnections(
    $id: ID!
    $configVariables: [InputInstanceConfigVariable]
  ) {
    updateInstanceConfigVariables(
      input: { id: $id, configVariables: $configVariables }
    ) {
      errors {
        field
        messages
      }
    }
  }
`;

const deployInstanceMutation = gql`
  mutation DeployInstance($id: ID!) {
    deployInstance(input: { id: $id }) {
      errors {
        field
        messages
      }
    }
  }
`;

async function getInstances() {
  const instances: Instance[] = [];
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await client.request<InstancesQueryResults>(
      instancesQuery,
      { cursor }
    );
    instances.push(...response.instances.nodes);
    hasNextPage = response.instances.pageInfo.hasNextPage;
    cursor = response.instances.pageInfo.endCursor;
  } while (hasNextPage);
  return instances;
}

async function bindInstances() {
  const instances = await getInstances();
  const waiting: string[] = [];
  let bound = 0;
  let deployed = 0;

  for (const instance of instances) {
    const customerActivated = instance.configVariables.nodes.filter(
      (cv) =>
        cv.requiredConfigVariable.scopedConfigVariable?.managedBy === "CUSTOMER"
    );
    if (customerActivated.length === 0) continue;

    const bindings: { key: string; customerConfigVariableId: string }[] = [];
    let allActive = true;
    for (const cv of customerActivated) {
      const { key, scopedConfigVariable } = cv.requiredConfigVariable;
      const response = await client.request<FindCustomerConnectionResponse>(
        findCustomerConnectionQuery,
        {
          stableKey: scopedConfigVariable!.stableKey,
          customer: instance.customer.id,
        }
      );
      const record = response.customerConfigVariables.nodes.find(
        (r) => !r.isTest
      );
      if (!record) {
        allActive = false;
        waiting.push(
          `${instance.name}: the customer has not activated "${key}" yet.`
        );
        continue;
      }
      if (record.status !== "ACTIVE") {
        allActive = false;
        waiting.push(
          `${instance.name}: the customer has not authorized "${key}" yet.`
        );
      }
      if (cv.customerConfigVariable?.id !== record.id) {
        bindings.push({ key, customerConfigVariableId: record.id });
      }
    }

    if (bindings.length > 0) {
      const response = await client.request<{
        updateInstanceConfigVariables: MutationErrors;
      }>(updateInstanceConfigVariablesMutation, {
        id: instance.id,
        configVariables: bindings,
      });
      throwOnErrors(
        `Bind "${instance.name}"`,
        response.updateInstanceConfigVariables
      );
      bound++;
    }

    // restoreData() tried to deploy this instance and could not; deploy it now
    // that every customer-activated connection is bound and authorized.
    if (!instance.lastDeployedAt && allActive) {
      const response = await client.request<{
        deployInstance: MutationErrors;
      }>(deployInstanceMutation, { id: instance.id });
      throwOnErrors(`Deploy "${instance.name}"`, response.deployInstance);
      deployed++;
    }
  }

  console.log(`Instances: ${bound} bound, ${deployed} deployed.`);
  if (waiting.length > 0) {
    console.log("\nWaiting on customers (re-run this after they authorize):");
    for (const item of waiting) console.log(`  - ${item}`);
  }
}

export default bindInstances;
