// Vercel function for every /api/<action> address. All the work is in src/handler.js.
import { handle, clientIp } from "../src/handler.js";

export default {
  fetch: (request) => handle(request, clientIp(request.headers)),
};
