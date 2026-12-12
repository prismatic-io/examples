import { ClientError, GraphQLClient } from "graphql-request";
import fetchRetry from "fetch-retry";
import fs from "fs";

/**
 * Set up GraphQL Client. You must set a PRISMATIC_API_KEY environment variable,
 * and PRISMATIC_URL for a region other than US Commercial. For example, run
 *   PRISMATIC_API_KEY=$(prism me:token) npm run backup
 */
const PRISMATIC_URL = process.env.PRISMATIC_URL || "https://app.prismatic.io";
const PRISMATIC_API_ENDPOINT = `${PRISMATIC_URL}/api`;

export const PRISMATIC_API_KEY = process.env.PRISMATIC_API_KEY;
if (!PRISMATIC_API_KEY) {
  throw new Error("You must set a PRISMATIC_API_KEY environment variable.");
}
const client = new GraphQLClient(PRISMATIC_API_ENDPOINT, {
  headers: {
    Authorization: `Bearer ${PRISMATIC_API_KEY}`,
  },
  fetch: fetchRetry(fetch, {
    retries: 5,
    retryDelay: 800,
  }),
});

/**
 * Send a GraphQL request. Use this instead of client.request: a graphql-request
 * error's message contains the request's variables and the response body, which
 * can hold connection values and OAuth tokens. This rethrows only the API's
 * error messages. A message about an invalid variable quotes the variable's
 * value, so it is cut to the variable's name.
 */
export async function request<T>(
  document: string,
  variables: Record<string, unknown> = {}
): Promise<T> {
  try {
    return await client.request<T>(document, variables);
  } catch (error) {
    if (error instanceof ClientError) {
      const messages =
        error.response.errors
          ?.map(({ message }) =>
            message.replace(
              /^(Variable '\$\w+') got invalid value[\s\S]*/,
              "$1 got an invalid value"
            )
          )
          .join("; ") || `HTTP ${error.response.status}`;
      throw new Error(messages);
    }
    throw error;
  }
}

/**
 * Mutations report validation problems in an `errors` list instead of failing
 * the request, so every mutation's result is checked with one of these.
 */
export interface MutationErrors {
  errors: { field: string; messages: string[] }[];
}

/** The errors as one line, or "" if there are none. */
export function errorText(payload: MutationErrors) {
  return payload.errors
    .map(({ field, messages }) => `${field}: ${messages.join(", ")}`)
    .join("; ");
}

export function throwOnErrors(action: string, payload: MutationErrors) {
  if (payload.errors.length > 0) {
    throw new Error(`${action} failed: ${errorText(payload)}`);
  }
}

/** An error's message, never the error object: printing that could show request data. */
export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "unknown error";
}

// Backup files and connection meta hold OAuth tokens. A JSON.parse error quotes
// part of its input, so nothing here lets one reach the console.

/** Read a backup file. A parse error names the file, not its contents. */
export function readBackupFile<T>(file: string): T {
  try {
    return JSON.parse(fs.readFileSync(file).toString());
  } catch {
    throw new Error(`${file} is missing or is not valid JSON.`);
  }
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  tokenType: string | null;
  expiresIn: number | null;
  refreshAt: string | null;
  context: string | null;
  additionalTokenFields: string | null;
}

const STANDARD_TOKEN_FIELDS = new Set([
  "access_token",
  "refresh_token",
  "token_type",
  "expires_in",
]);

/**
 * Read the OAuth 2.0 tokens from a connection's meta, in the shape the
 * update*OAuth2Connection mutations take. Returns null if there is no access
 * token. Adapted from getTokens in scripts/migrate-to-reusable-connection.
 */
export function getTokens(
  meta: string | null,
  refreshAt: string | null
): OAuthTokens | null {
  if (!meta) return null;
  let parsed: { token?: Record<string, unknown>; context?: unknown };
  try {
    parsed = JSON.parse(meta);
  } catch {
    return null;
  }
  const token = parsed.token;
  if (!token || typeof token.access_token !== "string" || !token.access_token) {
    return null;
  }
  const additionalFields = Object.fromEntries(
    Object.entries(token).filter(([key]) => !STANDARD_TOKEN_FIELDS.has(key))
  );
  const expiresIn = Number.parseInt(String(token.expires_in ?? ""), 10);
  return {
    accessToken: token.access_token,
    refreshToken:
      typeof token.refresh_token === "string" ? token.refresh_token : null,
    tokenType: typeof token.token_type === "string" ? token.token_type : null,
    expiresIn: Number.isNaN(expiresIn) ? null : expiresIn,
    refreshAt,
    context: parsed.context ? JSON.stringify(parsed.context) : null,
    additionalTokenFields: Object.keys(additionalFields).length
      ? JSON.stringify(additionalFields)
      : null,
  };
}
