# Prismatic Examples

This repository contains example connectors, integrations, and API scripts for [Prismatic](https://prismatic.io/docs/). The Prismatic docs refer to many of them, and you can use any of them as a starting point for your own project.

## What's here

| Directory                                              | Contents                                                                                                                                             |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [components/](components/)                             | Custom connectors (also called components) written in TypeScript                                                                                     |
| [integrations/code-native/](integrations/code-native/) | Code-native integrations written in TypeScript, including [AI data enrichment and agent examples](integrations/code-native/data-enrichment-with-ai/) |
| [integrations/low-code/](integrations/low-code/)       | Low-code integrations, exported as YAML                                                                                                              |
| [scripts/](scripts/)                                   | Scripts and small apps that call Prismatic's GraphQL API or receive its event webhooks                                                               |

The README in each directory describes all of its examples.

## Notable examples

**Connectors**

- [grpc-example](components/grpc-example/): fetch data from a gRPC API
- [on-prem-example](components/on-prem-example/): reach a service on a private network through the on-prem agent
- [salesforce-field-mapping-example](components/salesforce-field-mapping-example/): build a field mapper with a JSON Forms data source
- [sftp-streaming](components/sftp-streaming/): stream a large file to an SFTP server without holding the whole file in memory

**Integrations**

- [generic-mcp-example](integrations/code-native/generic-mcp-example/): expose a flow to AI agents as an MCP tool
- [simple-initial-data-sync](integrations/code-native/simple-initial-data-sync/): backfill records in batches on deploy, then process new ones by webhook
- [slack-with-components](integrations/code-native/slack-with-components/) and [slack-no-components](integrations/code-native/slack-no-components/): the same integration built with and without the existing Slack connector
- [slack-chatbot-agent](integrations/code-native/data-enrichment-with-ai/slack-chatbot-agent/): a Slack assistant that calls Prismatic integrations as tools

**Scripts**

- [backup-integrations-and-instances](scripts/backup-integrations-and-instances/): back up integrations and instances to disk, and restore them
- [replay-failed-executions](scripts/replay-failed-executions/): find and replay an instance's failed executions
- [sync-reusable-connections](scripts/sync-reusable-connections/): create any reusable connections a tenant is missing before your CI/CD pipeline imports integrations

## Run an example

To build the TypeScript examples, you need Node.js. If you use [mise](https://mise.jdx.dev/), run `mise install` to get the version pinned in [mise.toml](mise.toml). To import an example into Prismatic, you also need the [Prism CLI](https://prismatic.io/docs/cli/).

Each TypeScript example has its own dependencies, so run `npm install` in the directory of the example you want to use. These commands build a code-native integration and import it into your Prismatic organization:

```bash
git clone https://github.com/prismatic-io/examples.git
cd examples/integrations/code-native/generic-mcp-example
npm install
npm run build
prism login
prism integrations:import --open
```

The steps are different for connectors, low-code integrations, and scripts. Follow the README for the example you're using.

## Documentation

- [Custom connectors](https://prismatic.io/docs/custom-connectors/)
- [Code-native integrations](https://prismatic.io/docs/integrations/code-native/)
- [Low-code integration designer](https://prismatic.io/docs/integrations/low-code-integration-designer/)
- [Agentic flows and MCP](https://prismatic.io/docs/ai/model-context-protocol/)
- [GraphQL API](https://prismatic.io/docs/api/)

## Related repositories

- [spectral](https://github.com/prismatic-io/spectral): the TypeScript SDK that these connectors and code-native integrations use
- [components](https://github.com/prismatic-io/components): source code for Prismatic's built-in connectors
- [agent-skills](https://github.com/prismatic-io/agent-skills): skills that help AI coding assistants build connectors and integrations. Install them with `npx skills add prismatic-io/agent-skills`.

## License

This repository is [MIT licensed](./LICENSE).
