import exportConnections from "./exportConnections";
import restoreConnections from "./restoreConnections";
import bindInstances from "./bindInstances";

const action = process.argv[2];

switch (action) {
  case "backup":
    await exportConnections();
    break;
  case "restore":
    await restoreConnections();
    break;
  case "bind":
    await bindInstances();
    break;
  default:
    throw new Error("Must select 'backup', 'restore' or 'bind'");
}
