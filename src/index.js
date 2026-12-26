import { handleApiRequest } from "./api.js";

export default {
  async fetch(request, env) {
    const apiResponse = await handleApiRequest(request);
    if (apiResponse) return apiResponse;
    return env.ASSETS.fetch(request);
  },
};
