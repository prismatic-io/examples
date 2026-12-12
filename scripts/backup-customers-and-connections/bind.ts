/**
 * `npm run bind`: run against the new tenant once its instances exist, and again
 * as customers authorize their connections. For each instance that uses a
 * customer-activated connection it:
 *   1. binds the connection to the customer's record, if the record exists now
 *      (a record created after the instance doesn't bind by itself)
 *   2. deploys the instance, once all of its connections are authorized, because
 *      a binding takes effect only on the next deploy
 * With --dry-run it only reads, and prints what it would bind and deploy.
 */

import { gql } from "graphql-request";
import { MutationErrors, request, throwOnErrors } from "./client";
import {
  deploy,
  findCustomerRecord,
  getUnauthorizedConnections,
} from "./queries";
import { createReport } from "./types";

const instancesQuery = gql`
  query getInstances($cursor: String) {
    instances(isSystem: false, after: $cursor, first: 50) {
      nodes {
        id
        name
        enabled
        lastDeployedAt
        needsDeploy
        customer {
          id
          name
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
  enabled: boolean;
  lastDeployedAt: string | null;
  needsDeploy: boolean;
  customer: { id: string; name: string };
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

async function getInstances() {
  const instances: Instance[] = [];
  let hasNextPage = false;
  let cursor: string = "";
  do {
    const response = await request<{
      instances: {
        nodes: Instance[];
        pageInfo: { hasNextPage: boolean; endCursor: string };
      };
    }>(instancesQuery, { cursor });
    instances.push(...response.instances.nodes);
    hasNextPage = response.instances.pageInfo.hasNextPage;
    cursor = response.instances.pageInfo.endCursor;
  } while (hasNextPage);
  return instances;
}

const bindMutation = gql`
  mutation bindCustomerConnections(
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

/**
 * Bind one instance and deploy it if it is ready. Returns what it did (such as
 * ["bound", "deployed"]) and the connections that hold back its deploy.
 */
async function bindInstance(
  instance: Instance,
  dryRun: boolean
): Promise<{ done: string[]; waitingFor: string[] }> {
  const done: string[] = [];

  // 1. Bind each customer-activated connection to the customer's record.
  const bindings: { key: string; customerConfigVariableId: string }[] = [];
  for (const cv of instance.configVariables.nodes) {
    const { key, scopedConfigVariable } = cv.requiredConfigVariable;
    if (scopedConfigVariable?.managedBy !== "CUSTOMER") continue;
    const record = await findCustomerRecord(
      scopedConfigVariable.stableKey,
      instance.customer.id
    );
    if (record && cv.customerConfigVariable?.id !== record.id) {
      bindings.push({ key, customerConfigVariableId: record.id });
    }
  }
  if (bindings.length > 0) {
    if (!dryRun) {
      const response = await request<{
        updateInstanceConfigVariables: MutationErrors;
      }>(bindMutation, { id: instance.id, configVariables: bindings });
      throwOnErrors("Bind", response.updateInstanceConfigVariables);
    }
    done.push(dryRun ? "would bind" : "bound");
  }

  // 2. Deploy it, once every connection is authorized: a binding, like any
  // config change, takes effect only on the next deploy. needsDeploy picks up an
  // instance bound on an earlier run whose deploy waited or failed. In a dry run
  // the binds above haven't happened, so a connection they would authorize can
  // still be listed here.
  if (bindings.length === 0 && !instance.needsDeploy) {
    return { done, waitingFor: [] };
  }
  const waitingFor = await getUnauthorizedConnections(instance.id);
  if (waitingFor.length > 0) return { done, waitingFor };
  // A new instance is disabled until its first deploy, so only one that was
  // deployed and then disabled is disabled again.
  const enabled = !instance.lastDeployedAt || instance.enabled;
  if (!dryRun) await deploy(instance.id, enabled);
  done.push(dryRun ? "would deploy" : "deployed");
  return { done, waitingFor: [] };
}

async function bindInstances({ dryRun }: { dryRun: boolean }) {
  const instances = (await getInstances()).filter((instance) =>
    instance.configVariables.nodes.some(
      (cv) => cv.requiredConfigVariable.scopedConfigVariable?.managedBy === "CUSTOMER"
    )
  );
  const report = createReport();
  if (dryRun) console.log("Dry run: nothing will be bound or deployed.\n");

  for (const instance of instances) {
    const label = `instance "${instance.name}" (${instance.customer.name})`;
    try {
      const { done, waitingFor } = await bindInstance(instance, dryRun);
      if (waitingFor.length > 0) {
        const soFar = done.length > 0 ? ` (${done.join(" and ")})` : "";
        report.item(
          "waiting",
          `${label}${soFar}: ${waitingFor.join(", ")} not authorized yet. Run this again once they are.`
        );
      } else if (done.length > 0) {
        report.item(done.join(" and "), label);
      }
    } catch (error) {
      report.error(label, error);
    }
  }

  report.finish();
}

export default bindInstances;
