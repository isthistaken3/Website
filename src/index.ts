// src/index.ts
//export interface Env {
  //ASSETS: Fetcher;
  //DB: D1Database;
//}

//export default {
 // async fetch(request: Request, env: Env): Promise<Response> {
 //   const url = new URL(request.url);

 //   if (url.pathname.startsWith("/api/")) {
  //    const result = await env.DB
   //     .prepare("SELECT 1 AS ok")
  //      .first();

   //   return Response.json(result);
  //  }
//
   // return env.ASSETS.fetch(request);
//  },
//};

//test
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/db-test") {
      try {
        const result = await env.DB
          .prepare("SELECT 1 AS ok")
          .first();

        return Response.json({
          worker_reached: true,
          database_connected: true,
          result
        });
      } catch (error) {
        return Response.json({
          worker_reached: true,
          database_connected: false,
          error: String(error)
        }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
