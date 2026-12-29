import { accountArea } from "./account";
import { agentsArea } from "./agents";
import { billingArea } from "./billing";
import { boardsArea } from "./boards";
import { filesArea } from "./files";
import { issuesArea } from "./issues";
import { platformArea } from "./platform";
import { sharingArea } from "./sharing";
import { storageArea } from "./storage";
import type { ApiArea } from "./types";
import { workspaceArea } from "./workspace";

/** Every documented area, in the order the docs list them. */
export const apiAreas: readonly ApiArea[] = [
  accountArea, filesArea, storageArea, sharingArea, boardsArea, issuesArea, workspaceArea, billingArea, agentsArea, platformArea,
];
