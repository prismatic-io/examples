/**
 * Back up and restore customers and reusable connections. Please read README.md
 * for the order to run these in.
 *   npm run backup                   (old tenant)
 *   npm run restore [-- --dry-run]   (new tenant)
 *   npm run bind [-- --dry-run]      (new tenant, once its instances exist)
 */

import { parseArgs } from "node:util";
import exportConnections from "./export";
import restoreConnections from "./restore";
import bindInstances from "./bind";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "dry-run": { type: "boolean", default: false } },
});
const dryRun = values["dry-run"];

switch (positionals[0]) {
  case "backup":
    await exportConnections();
    break;
  case "restore":
    await restoreConnections({ dryRun });
    break;
  case "bind":
    await bindInstances({ dryRun });
    break;
  default:
    throw new Error("Must select 'backup', 'restore' or 'bind'");
}
