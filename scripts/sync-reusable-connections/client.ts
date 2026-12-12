import fetchRetry from "fetch-retry";
import { GraphQLClient } from "graphql-request";

/**
 * Build an authenticated GraphQL client for a Prismatic tenant.
 *
 * Set PRISMATIC_URL to target a region other than US Commercial.
 * Authenticate with one of:
 *   - PRISMATIC_API_KEY: an access token (for example, from `prism me:token`)
 *   - PRISM_REFRESH_TOKEN: a refresh token (from `prism me:token --type refresh`),
 *     which this script exchanges for an access token. Add PRISMATIC_TENANT_ID
 *     if your user belongs to more than one tenant in the region.
 */
export const getClient = async (): Promise<GraphQLClient> => {
  const prismaticUrl = (
    process.env.PRISMATIC_URL ?? "https://app.prismatic.io"
  ).replace(/\/$/, "");

  const accessToken =
    process.env.PRISMATIC_API_KEY ?? (await exchangeRefreshToken(prismaticUrl));

  return new GraphQLClient(`${prismaticUrl}/api`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    fetch: fetchRetry(fetch, { retries: 5, retryDelay: 800 }),
  });
};

const exchangeRefreshToken = async (prismaticUrl: string) => {
  const { PRISM_REFRESH_TOKEN, PRISMATIC_TENANT_ID } = process.env;
  if (!PRISM_REFRESH_TOKEN) {
    throw new Error(
      "Set a PRISMATIC_API_KEY or PRISM_REFRESH_TOKEN environment variable.",
    );
  }

  const response = await fetch(`${prismaticUrl}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      refresh_token: PRISM_REFRESH_TOKEN,
      ...(PRISMATIC_TENANT_ID ? { tenant_id: PRISMATIC_TENANT_ID } : {}),
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string;
  };
  if (!response.ok || !body.access_token) {
    throw new Error(
      `Unable to exchange PRISM_REFRESH_TOKEN for an access token (HTTP ${response.status}).`,
    );
  }
  return body.access_token;
};
