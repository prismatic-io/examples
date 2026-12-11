# Sync Reusable Connections Between Tenants

Integrations reference [reusable connections](https://prismatic.io/docs/integrations/connections/managing/#syncing-connections-between-tenants) (customer, organization (customer), organization (global), and user connections) by **stable key**.
When you import an integration into another tenant (for example, from a development tenant into a production tenant), each connection it references must already exist in that tenant with the same stable key.
Otherwise, the import fails with an error like this:

```
Required Config Var 'Acme Connection' references a Scoped Config Variable 'acme-api-key' that does not exist.
```

This script keeps reusable connections consistent across tenants.
You describe your connections in a `connections.json` file that you keep in version control, and run the script in your CI/CD pipeline before you import integrations.
For each connection in the file, the script:

- Creates the connection if no connection with its stable key exists
- Leaves the connection alone if it already exists, so you can run the script on every deploy
- Fails if an existing connection with that stable key has a different type, component, or connection, since those can't change after a connection is created

Secrets such as OAuth 2.0 client secrets and API keys are read from environment variables, so you can store them in your CI/CD system's secret storage.
The script never reads credentials from Prismatic, and it doesn't copy customers' own credentials: customers still authenticate customer connections in each tenant.

## Running this script

This script requires Node.js 22 or later. Install dependencies with:

```bash
npm install
```

### Authenticate

Set one of these environment variables:

- `PRISMATIC_API_KEY`: an access token, like the one `prism me:token` prints.
  Access tokens expire, so use this for local testing.
- `PRISM_REFRESH_TOKEN`: a refresh token from `prism me:token --type refresh`.
  The script exchanges it for an access token, which makes it a good fit for CI/CD.
  If your user belongs to more than one tenant in the region, also set `PRISMATIC_TENANT_ID` (run `prism me` to find a tenant's ID).

The script runs against the US Commercial stack by default.
To run it against another region (EU, AUS, CA, GovCloud, private cloud, etc.), also set a `PRISMATIC_URL` environment variable for your region.
See [Authentication in a CI/CD system](https://prismatic.io/docs/api/ci-cd-system/) for details.

### Describe your connections

Create a `connections.json` file.
[connections.example.json](./connections.example.json) shows one of each common type:

```json
{
  "connections": [
    {
      "stableKey": "acme-api-key",
      "name": "Acme API Key",
      "description": "Each customer's Acme API key, entered by our team",
      "type": "organization-customer",
      "component": { "key": "http", "public": true },
      "connectionKey": "apiKey",
      "inputs": {
        "apiKey": { "suppliedBy": "customer" },
        "headerName": "X-API-Key",
        "authScheme": "None"
      }
    }
  ]
}
```

| Field           | Description                                                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stableKey`     | The connection's stable key. Integrations reference the connection by this key, so it must match in every tenant.                                                                 |
| `name`          | The connection's display name.                                                                                                                                                    |
| `description`   | Optional notes about the connection.                                                                                                                                              |
| `type`          | `organization` (organization (global)), `organization-customer` (organization (customer)), `customer`, or `user`.                                                                 |
| `component`     | The component's `key`, and `public: true` for a Prismatic connector or `public: false` for a custom connector. The script uses the latest version of the component in the tenant. |
| `connectionKey` | The key of the component's connection. Run `prism components:connections:list <componentKey>` to list a component's connections and their inputs.                                 |
| `inputs`        | The connection's input values, keyed by input name.                                                                                                                               |

Each input is one of:

- A string, for a value your organization supplies that isn't secret (like a URL or scopes)
- `{ "env": "VAR_NAME" }`, for a value your organization supplies that's read from an environment variable (use this for client secrets, API keys, and other secrets)
- `{ "suppliedBy": "customer" }`, for an input that's left blank and filled in for each customer.
  For a `customer` connection, customers enter it themselves; for an `organization-customer` connection, your team enters it for each customer.
- `{ "suppliedBy": "user" }`, for an input each user fills in on a `user` connection

Omit optional inputs you don't need.
An `organization` connection must supply every required input.
A `customer` or `organization-customer` connection must leave at least one input for customers.
The exception is a `customer` connection that uses OAuth 2.0 authorization code, which can supply every input because customers authenticate through the OAuth 2.0 flow.
An `organization-customer` connection can't use an OAuth 2.0 authorization code connection, since your team can't complete that flow on a customer's behalf.

### Generate a starting file from an existing tenant

If you've already created connections in your development tenant, you can generate a `connections.json` from them:

```bash
PRISMATIC_API_KEY=$(prism me:token) npm run export
```

The export lists every reusable connection in the tenant.
Inputs your organization supplies are written as environment variable references (for example, `{ "env": "ACME_API_KEY_HEADER_NAME" }`), because the script doesn't read credentials from Prismatic.
Review the file, remove connections you don't want to sync, and replace non-secret references with literal values if you like.
Pass `--file <path>` to write somewhere else, and `--force` to overwrite an existing file.

### Ensure the connections exist

Preview what the script will do with `--dry-run`:

```bash
PRISMATIC_API_KEY=$(prism me:token) npm run start -- --dry-run
```

```
[exists] openai-global
[would create] acme-api-key
[exists] hubspot-oauth
```

Then run it without `--dry-run` to create missing connections.
Note the `--` after `npm run start`, which tells npm to pass the remaining arguments to the script.
Pass `--file <path>` to read a definitions file other than `connections.json`.

The script exits with a non-zero status if any connection fails, so your pipeline stops before it imports integrations that depend on a missing connection.

### Update existing connections

By default, the script doesn't change connections that already exist.
To push the values in your definitions file to existing connections (for example, after rotating a client secret), pass `--update`:

```bash
npm run start -- --update
```

This replaces each existing connection's name, description, and input values with the ones in your file.
When input values change, Prismatic redeploys instances that use the connection so they pick up the new values.
Pass `--no-redeploy` to skip that.

## Running in CI/CD

Run the script after you publish custom connectors (a connection can only be created after its component exists in the tenant) and before you import integrations.
This GitHub Actions job, for example, ensures connections exist in a production tenant:

```yaml
jobs:
  sync-connections:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
        working-directory: scripts/sync-reusable-connections
      - run: npm run start -- --file ../../connections.json
        working-directory: scripts/sync-reusable-connections
        env:
          PRISMATIC_URL: ${{ vars.PRISMATIC_URL }}
          PRISM_REFRESH_TOKEN: ${{ secrets.PRISM_REFRESH_TOKEN }}
          PRISMATIC_TENANT_ID: ${{ vars.PRISMATIC_TENANT_ID }}
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          HUBSPOT_CLIENT_ID: ${{ vars.HUBSPOT_CLIENT_ID }}
          HUBSPOT_CLIENT_SECRET: ${{ secrets.HUBSPOT_CLIENT_SECRET }}

  publish-integrations:
    needs: sync-connections
    # ...
```

If you use separate OAuth 2.0 apps for development and production, store each tenant's client ID and secret separately and supply the right pair to each run.

## Limitations

- A connection's stable key, type, and component connection can't change after it's created.
  If one of these differs, delete the connection in the target tenant and run the script again, or give the connection a new stable key.
- A connection is created against the latest version of its component in the target tenant.
  Running the script with `--update` doesn't move an existing connection to a newer component version.
- The script manages connection definitions, not credentials that customers or users enter.
  Each customer authenticates customer connections in each tenant, and your team enters organization (customer) connection values for each customer in each tenant.
