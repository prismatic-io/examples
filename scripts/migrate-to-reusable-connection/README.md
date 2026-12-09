# Migrate to a reusable customer connection

This script moves the deployed instances of an integration from an [integration-scoped connection](https://prismatic.io/docs/integrations/connections/integration-specific/) to a reusable [customer connection](https://prismatic.io/docs/integrations/connections/integration-agnostic-connections/customer-activated/), without asking your customers to authenticate again.
For each instance, it:

1. Reads the instance's current connection values, including OAuth 2.0 access and refresh tokens.
2. Creates a customer connection for the instance's customer with those values.
3. Updates the instance to a version of the integration that references the reusable connection.
4. Points the instance at the new customer connection and redeploys it.

See [Migrating to reusable connections](https://prismatic.io/docs/integrations/connections/migrating-to-reusable-connections/) for the full process, including how to prepare the reusable connection and the new integration version.

## Before you run this script

1. Create a reusable customer connection with the same organization-managed values (OAuth 2.0 client ID and secret, authorize and token URLs, scopes) as your integration-scoped connection.
   Tokens issued to one OAuth 2.0 client can't be refreshed with another client's credentials.
2. Publish a new version of your integration that replaces the integration-scoped connection with a reference to the reusable connection.
   In a code-native integration, keep the config variable's name and use `customerActivatedConnection({ stableKey: "..." })`.
3. Run the script as a Prismatic user who can view sensitive organization and customer data, like an owner, admin, or integrator.
   Other users can't read the tokens and credentials stored on an instance's connection.

## Running this script

This script requires Node.js 22 or later. Install dependencies with:

```bash
npm install
```

Then, run the script with the ID of your integration (any version) and the name of the connection config variable.
Note the `--` after `npm run start`, which tells npm to pass the remaining arguments to the script.
Start with a dry run, which reports what the script would do without changing anything:

```bash
npm run start -- \
  --integration-id SW50ZWdyYXRpb246... \
  --connection-key "Acme Connection" \
  --dry-run
```

To try the migration on one customer first, add `--customer-external-id` (you can repeat the flag for several customers).
When you're satisfied with the output, run the script again without `--dry-run`.

| Flag                         | Description                                                                                                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--integration-id`           | Required. The ID of the integration. Any version's ID works.                                                                                                                                        |
| `--connection-key`           | Required. The name of the integration-scoped connection config variable, like `Acme Connection`.                                                                                                    |
| `--target-connection-key`    | The name of the connection config variable in the new version, if you renamed it. Defaults to `--connection-key`.                                                                                   |
| `--target-version`           | The version number to move instances to. Defaults to the latest available version. That version must reference a reusable customer connection.                                                      |
| `--customer-external-id`     | Only migrate instances that belong to the customer with this external ID. Repeat the flag for several customers.                                                                                    |
| `--connection-per-instance`  | Create a separate customer connection for each instance, named after the instance. By default, a customer's instances share one customer connection, created from the first instance's credentials. |
| `--use-existing-connections` | If a customer already has exactly one connection for the reusable connection, use it instead of creating one.                                                                                       |
| `--dry-run`                  | Report what the script would do without making changes.                                                                                                                                             |

The `start` script uses the [prism CLI tool](https://www.npmjs.com/package/@prismatic-io/prism) to fetch an API token (`prism me:token`), so make sure you've logged in with `prism login`.
If you'd rather supply a token yourself, set a `PRISMATIC_API_KEY` environment variable and run `npx tsx index.ts` with the same arguments.

Note that this script runs against the US Commercial stack by default. If you'd like to run it against another region (EU, AUS, CA, GovCloud, private cloud, etc.) also provide a `PRISMATIC_URL` environment variable for your region.

The script never prints access tokens, refresh tokens or other credentials.
It exits with a non-zero status if any instance fails to migrate.

## How the script handles edge cases

- **Re-running the script:** The script names the customer connections it creates after the reusable connection (or, with `--connection-per-instance`, after the reusable connection and the instance).
  On a later run, it uses a connection with that name instead of creating another, and it doesn't overwrite that connection's tokens, which Prismatic may have refreshed since.
  Instances that already use a customer connection are skipped, so you can re-run the script safely after fixing a failure.
- **Customers with several instances:** By default, all of a customer's instances share one customer connection, created from the first instance's credentials, and the other instances' tokens are discarded.
  If a customer's instances connect to different third-party accounts, use `--connection-per-instance`.
- **Customers who already have a customer connection:** By default, the script creates its own connection from the instance's credentials and notes that the customer has others.
  With `--use-existing-connections`, the script uses the customer's connection when they have exactly one.
- **Connections that aren't OAuth 2.0:** For connections like API keys, the script copies the instance's connection values that the reusable connection doesn't define into the customer connection.
- **Instances on older versions:** Instances on any earlier version of the integration move to the target version.
  Their other config variable values carry over. If the target version adds a required config variable without a default value, deploying fails and the script rolls the instance back.
- **Instances the script skips:** Disabled instances (deploying them would enable them), instances without the named connection, OAuth 2.0 connections without tokens, and connections whose status isn't active (the customer needs to reconnect).
- **Failures and rollback:** If updating or deploying an instance fails, the script returns the instance to its original version, restores its connection values and tokens, redeploys it, and deletes any customer connection it created for that instance.

## Limitations

- After an instance moves to the new version, its integration-scoped connection values are gone.
  The script can roll back an instance only during the run in which it migrated the instance.
  To undo a migration later, publish a fix as a new version, or have the customer reconnect on the older version.
- The new customer connection keeps the old connection's next refresh time.
  The script reads each instance's tokens immediately before migrating it, but if the third-party app rotates refresh tokens, a refresh in that short window invalidates the copy.
- The script doesn't migrate [user-level connections](https://prismatic.io/docs/integrations/connections/integration-agnostic-connections/user/) or instances' test connections.
