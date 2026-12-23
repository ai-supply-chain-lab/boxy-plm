import {share} from "./sharing.js"
// One entry point for the planning-intelligence operations added on top of the core PLM.
import { can, accessOps } from "./access.js";
import { financeOps } from "./finance.js";
import { priceOp, ltbOp, alternateOps } from "./sourcing.js";
import { bulkOps } from "./bulk.js";
import { connectOps } from "./api.js";
import { agentOps, AGENT_KINDS } from "./changeAgent.js";

export const EDGE_KINDS = [
  "financeSign",
  "financeInputs",
  "price",
  "ltbSave",
  "alternate",
  "altWeights",
  "shareFile",
  "access",
  "restrict",
  "person",
  "bulk",
  "bulkUndo",
  "apiToken",
  "webhook",
  ...AGENT_KINDS,
];

export function edgeOps(s, u, p, fail, log, handlers) {
  const may = (cap) => can(s, u, cap);
  switch (p.kind) {
    case "financeSign":
    case "financeInputs":
      return financeOps(s, u, p, fail, log, may);
    case "price":
      if (!may("prices")) fail("Your role cannot record quotes. Ask Supply Chain or an Admin.");
      return priceOp(s, u, p.fields || {}, fail, log);
    case "ltbSave":
      return ltbOp(s, u, p.fields || {}, fail, log);
    case "alternate":
    case "altWeights":
      return alternateOps(s, u, p, fail, log);
    case "shareFile":return share(s,u,p,fail,log);
    case "access":
    case "restrict":
    case "person":
      return accessOps(s, u, p, fail, log);
    case "bulk":
    case "bulkUndo":
      if (!may("bulk")) fail("Your role cannot use bulk edit.");
      return bulkOps(s, u, p, fail, log, handlers);
    case "apiToken":
    case "webhook":
      return connectOps(s, u, p, fail, log, may);
    case "agentPropose":
    case "agentAccept":
    case "agentDiscard":
      return agentOps(s, u, p, fail, log, handlers);
    default:
      fail("Unknown operation.");
  }
}
