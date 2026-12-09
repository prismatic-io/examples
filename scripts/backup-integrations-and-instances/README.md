# Backup Integrations and Instances

This example script demonstrates how you could wrap Prismatic's GraphQL API to create a backup of all of your integrations and their deployed instances.
This is handy if you'd like to save a snapshot of your integrations and instances.

![Backup Screenshot](backup-screenshot.png)

When it's run, a directory called `backups/` will be created, with a subfolder for each integration you've backed up, along with their respective instances.

In the unlikely event that an entire region is damaged and not recoverable (we don't expect this to happen!) you can then restore your integrations and instances.

![Restore Screenshot](restore-screenshot.png)

## Low-code vs. code-native integrations

This script backs up each integration's YAML definition, and restores integrations by importing that YAML.
That approach is intended primarily for **low-code** integrations built in Prismatic's integration designer.

**Code-native** integrations are defined in TypeScript, and their source code (kept in your own version control) is the source of truth.
To restore a code-native integration, build and import it from its source code (for example, `npm run build && prism integrations:import`) rather than relying on the backed-up YAML definition.
Each integration's backed-up `metadata.json` includes an `isCodeNative` field so you can identify which integrations need to be restored this way.

## Running the script

This script requires Node.js 22 or later. Install dependencies with:

```bash
npm install
```

To run this script, you will need to supply a Prismatic API key as an environment variable `PRISMATIC_API_KEY`.
If you have the [prism CLI tool](https://www.npmjs.com/package/@prismatic-io/prism) installed, you can use it to fetch a valid token:

```bash
PRISMATIC_API_KEY=$(prism me:token) npm run backup
```

Note that this script runs against the US Commercial stack by default. If you'd like to run it against another region (EU, AUS, CA, GovCloud, private cloud, etc.) also provide a `PRISMATIC_URL` environment variable for your region.

If you've already generated a backup of your data and would like to now restore your backup, run

```bash
PRISMATIC_API_KEY=$(prism me:token) npm run restore
```

Note: Running the restore script will overwrite any integrations and instances currently in your tenant with ones saved in the backup.
Use caution, as restoring old backups can overwrite newer work.

## Moving to another tenant: customers and connections

`npm run backup` and `npm run restore` cover integrations and instances. Moving to another tenant (another region, or to or from private cloud) also needs your customers and connections in the new tenant first. Three more commands handle them:

| Command | Run against | What it does |
| --- | --- | --- |
| `npm run connections:backup` | Old tenant, after `npm run backup` | Saves customers and connections to `backups/customers.json` and `backups/connections.json`, and removes connection references from the instance backups (see below) |
| `npm run connections:restore` | New tenant, before `npm run restore` | Creates customers, connections and each customer's connection records, and carries organization-wide OAuth tokens |
| `npm run connections:bind` | New tenant, after `npm run restore` | Points instances at each customer's customer-activated connection, and deploys those that are ready |

The full order is:

```bash
# Old tenant
export PRISMATIC_URL=https://app.prismatic.io
PRISMATIC_API_KEY=$(prism me:token) npm run backup
PRISMATIC_API_KEY=$(prism me:token) npm run connections:backup

# New tenant (log prism in to the new tenant first)
export PRISMATIC_URL=https://app.eu-west-1.prismatic.io
PRISMATIC_API_KEY=$(prism me:token) npm run connections:restore
PRISMATIC_API_KEY=$(prism me:token) npm run restore
PRISMATIC_API_KEY=$(prism me:token) npm run connections:bind
```

Publish your custom components to the new tenant before `connections:restore`.

Connections are matched by stable key, and customers by external ID, so `connections:restore` and `connections:bind` can be re-run safely. `npm run restore` cannot: run it once, against a tenant with no integrations or instances.

### What carries over

| Connection | Values | OAuth token |
| --- | --- | --- |
| Organization-wide | Yes | Yes |
| Organization-activated customer | Yes, each customer's record and the test credentials | Test credentials only. Authorize each customer's record again in the new tenant |
| Customer-activated | Yes, each customer's record | No. The customer re-authorizes from the marketplace, then run `connections:bind` |
| Instance-level | Yes, with the instance (`npm run restore`) | Yes |

A customer's OAuth token is returned only to users of that customer, not to your organization, so it is not in the backup.

### Why `connections:backup` edits the instance backups

An instance that uses an organization-wide, organization-activated customer or customer-activated connection lists that connection's inputs in its backup. `createInstance` refuses them ("Inputs for variable ... are managed by a Scoped Config Variable and cannot be directly updated"), because they belong to the connection. `connections:backup` removes those entries from each instance file and keeps them in `connection-references.json` next to the integration. Organization-managed connections bind to the new instance by stable key on their own; `connections:bind` binds customer-activated ones.

Run `connections:backup` again whenever you run `npm run backup` again.

### Before you start

- Every customer needs an external ID. `npm run restore` finds each instance's customer by external ID and stops at the first one without. `connections:backup` lists any.
- Code-native integrations restore from source, not from the backed-up YAML (see above). Move their folders out of `backups/` before `npm run restore`, or it stops at the first one.
- The backup files contain connection values and OAuth tokens in plain text. Delete them when the move is done.
