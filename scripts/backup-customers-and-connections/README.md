# Back Up and Restore Customers and Connections

This script copies your customers and reusable connections from one Prismatic tenant to another, for example when you move to another region or to or from private cloud.
Restore customers and connections before you create instances in the new tenant: an instance needs its customer and the connections it uses to exist first.

It has three commands:

| Command | Run against | What it does |
| --- | --- | --- |
| `npm run backup` | Old tenant | Saves customers and reusable connections to `backups/customers.json` and `backups/connections.json` |
| `npm run restore` | New tenant, before creating instances | Creates customers, connections and each customer's connection records, and copies OAuth tokens where the backup has them |
| `npm run bind` | New tenant, once its instances exist | Binds instances to customer-activated connections as customers authorize them, and deploys each instance once all of its connections are authorized |

Customers are matched by external ID (by name when they have none) and connections by stable key, so each command can be run again safely.

If you only need connection definitions to exist in another tenant, for example in a CI/CD pipeline, see [sync-reusable-connections](../sync-reusable-connections/) instead.
To copy integrations and instances, see [backup-integrations-and-instances](../backup-integrations-and-instances/).

## Running this script

This script requires Node.js 22 or later. Install dependencies with:

```bash
npm install
```

Set `PRISMATIC_API_KEY` to an access token (for example, from `prism me:token`), and `PRISMATIC_URL` if your tenant is in a region other than US Commercial.

Before `npm run restore`, publish your custom components to the new tenant.

```bash
# Old tenant
PRISMATIC_API_KEY=$(prism me:token) npm run backup

# New tenant (log prism in to the new tenant first)
export PRISMATIC_URL=https://app.eu-west-1.prismatic.io
PRISMATIC_API_KEY=$(prism me:token) npm run restore
# ...create or restore your instances...
PRISMATIC_API_KEY=$(prism me:token) npm run bind
```

A customer-activated connection has no record in the new tenant until the customer authorizes it there, and the new record isn't attached to the instance on its own.
An instance can't be deployed until it is, and a binding takes effect only on the next deploy, so `npm run bind` binds and then deploys.
Run it again as more customers authorize their connections.

To see what `restore` or `bind` would change without changing anything, add `-- --dry-run`:

```bash
PRISMATIC_API_KEY=$(prism me:token) npm run restore -- --dry-run
```

## Output

Each command prints one line per item, such as `[created] connection "Acme Slack"`, `[exists]`, `[skipped]`, `[would create]` (dry run) or `[waiting]` (an instance whose connections are not authorized yet).
A failure prints `[error] <item>: <message>`, the command carries on with the next item, and it exits with code 1 at the end.
After the counts, `Still needs a person:` lists what to do by hand.

The commands never print connection values or OAuth tokens: errors show only the API's error message, and an error reading a backup file names the file, not its contents.

## What carries over

| Connection | Values | OAuth token |
| --- | --- | --- |
| Organization-wide | Yes | Yes |
| Organization-activated customer | Yes, each customer's record and the test credentials | Test credentials only. Authorize each customer's record again in the new tenant |
| Customer-activated | Yes, each customer's record | No. The customer re-authorizes from the marketplace, then run `npm run bind` |
| User connections | No. Their names are printed so you can create them by hand | No |

A customer's OAuth token is returned only to users of that customer, not to your organization, so it is not in the backup.

## Before you start

- The backup files contain connection values and OAuth tokens in plain text. They are written readable only by you and `backups/` is git-ignored; delete them when the move is done.
- Run the backup close to the move. Some OAuth providers rotate refresh tokens, so a token backed up days in advance can stop working once the old tenant refreshes it.
