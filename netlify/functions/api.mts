// SmartCase API as a Netlify Function (modern format). The implementation lives
// with the API in apps/api/src/netlify.ts.
import { handleRequest } from "../../apps/api/src/netlify.ts";

export default async (req: Request): Promise<Response> => {
  try {
    return await handleRequest(req);
  } catch (e) {
    console.error("SmartCase function error:", e);
    return new Response(JSON.stringify({ error: "SmartCase is temporarily unavailable." }), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  }
};
