# Slack With Components

This code-native integration sends messages to Slack using Prismatic's existing [Slack connector](https://prismatic.io/docs/components/slack/). It's one half of a pair. [Slack Without Components](../slack-no-components/) has the same flows and configuration but writes its own OAuth connection, HTTP client and data source. Compare the two to decide which approach suits your integration.

## What this integration does

- **Send TODO messages to Slack**: Fetches TODO items from an "Acme" API (a placeholder JSON endpoint) and posts a Slack message for each incomplete item.
- **Send Slack Message on Account Received**: Receives an XML webhook payload, parses it with [fast-xml-parser](https://www.npmjs.com/package/fast-xml-parser), returns the payload's `challenge` value in the HTTP response, and posts a summary of the new account to Slack.

The configuration wizard has three pages:

1. **Connections**: Authenticate with Slack using OAuth 2.0
2. **Slack Config**: Select a channel from a dropdown of public channels
3. **Other Config**: Set the Acme API endpoint and a webhook endpoint that is called when an instance is deployed or deleted

## How it uses the Slack component

Code-native integrations can use existing Prismatic components by [installing them as npm packages](https://prismatic.io/docs/integrations/code-native/existing-components/). This project depends on [@prismatic-io/components-slack](https://www.npmjs.com/package/@prismatic-io/components-slack) and imports it as `slack`. The integration uses three parts of the Slack component:

| Need              | Component piece                    | Used in                                  |
| ----------------- | ---------------------------------- | ---------------------------------------- |
| OAuth connection  | `slack.connections.oauth2`         | [src/configPages.ts](src/configPages.ts) |
| Channel dropdown  | `slack.dataSources.selectChannels` | [src/configPages.ts](src/configPages.ts) |
| Posting a message | `slack.actions.postMessage`        | [src/flows](src/flows)                   |

### Environment variables

The connection's client ID, client secret and signing secret come from environment variables. Copy [.env.example](.env.example) to `.env.local` and fill in your Slack app's credentials before you build:

```bash
cp .env.example .env.local
```

```bash
SLACK_CLIENT_ID=your-client-id
SLACK_CLIENT_SECRET=your-client-secret
SLACK_SIGNING_SECRET=your-signing-secret
```

tsdown reads `.env.local` at build time and inlines the `SLACK_*` values into the bundle (see [tsdown.config.mts](tsdown.config.mts)). `.env.local` is gitignored, so your credentials stay out of source control.

## With or without components?

**Using the connector (this project)** gets you:

- OAuth 2.0 configured for you. Authorize, token and revoke URLs come from the component as defaults.
- Prebuilt actions and data sources for Slack (posting messages, listing channels and users, managing conversations, and more) with typed inputs.
- Code that Prismatic maintains. When Slack's API changes, the component is updated and your integration code stays the same.
- Less code: no HTTP client, pagination loop or response handling to write.

**Writing it yourself** ([Slack Without Components](../slack-no-components/)) gets you:

- Full control over the connection's inputs, scopes and how tokens are used.
- Access to any Slack endpoint and full control over requests, responses, pagination and error handling.
- No component package to install or keep up to date.

Many integrations combine the two: they use a connector's connection and data sources, and make raw API calls where a prebuilt action doesn't fit. See [Using existing components in code-native integrations](https://prismatic.io/docs/integrations/code-native/existing-components/).

## Updating the Slack component

The component version is pinned in [package.json](package.json). To move to a newer version (for example, after the Slack component adds actions), run:

```bash
npm install --save-exact @prismatic-io/components-slack@latest
```

## Build, import and test

```bash
npm install
npm run build      # Bundle the integration into dist/
npm run import     # Build and import into Prismatic (requires the prism CLI)
npm test           # Run unit tests with Vitest
npm run lint       # Lint with Biome
npm run typecheck  # Type-check with tsc
```

After importing, open the integration in Prismatic, step through the configuration wizard and run each flow from the test runner. To test the webhook flow, POST an XML payload to the flow's webhook URL:

```bash
curl -X POST https://your-webhook-url \
  -H "Content-Type: application/xml" \
  -d '<notification>
  <type>new_account</type>
  <challenge>TEST-123-456</challenge>
  <account>
    <first>Nelson</first>
    <last>Bighetti</last>
    <company><name>Hooli</name><city>Palo Alto</city><state>CA</state></company>
  </account>
</notification>'
```

The response body should be `TEST-123-456`, and a message should appear in the channel you selected.
