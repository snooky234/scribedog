import type { ExternalSearchApi } from "@/platform/types";

import { postToHost } from "./bridge";

/**
 * "Search in all files" goes to VS Code's search view: it knows which
 * documents are open and unsaved, and its replace goes through them.
 */
export const externalSearch: ExternalSearchApi = {
  search: (request) => {
    postToHost({ type: "searchInVsCode", ...request });
  }
};
