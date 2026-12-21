
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  IMPORT_TOKEN: string;
}

// Same browser identification logic as server.py
function identifyBrowser(ua: string) {
  let browser = "Unknown";
  let version = "Unknown";

  if (ua.includes("Edg/")) {
    browser = "Microsoft Edge";
    version = ua.split("Edg/")[1].split(" ")[0];
  } else if (ua.includes("OPR/")) {
    browser = "Opera";
    version = ua.split("OPR/")[1].split(" ")[0];
  } else if (ua.includes("Firefox/")) {
    browser = "Firefox";
    version = ua.split("Firefox/")[1].split(" ")[0];
  } else if (ua.includes("Chrome/")) {
    browser = "G***le Chrome";
    version = ua.split("Chrome/")[1].split(" ")[0];
  } else if (ua.includes("Safari/")) {
    browser = "Safari";
    version = ua.includes("Version/")
      ? ua.split("Version/")[1].split(" ")[0]
      : "Unknown";
  }

  let os = "Unknown";

  if (ua.includes("Windows NT 10.0")) {
    os = "Windows 10/11";
  } else if (ua.includes("Windows NT 6.3")) {
    os = "Windows 8.1";
  } else if (ua.includes("Windows NT 6.2")) {
    os = "Windows 8";
  } else if (ua.includes("Windows NT 6.1")) {
    os = "Windows 7";
  } else if (ua.includes("Android")) {
    os = "Android";
  } else if (ua.includes("iPhone") || ua.includes("iPad")) {
    os = "iOS";
  } else if (ua.includes("Mac OS X")) {
    os = "macOS";
  } else if (ua.includes("Linux")) {
    os = "Linux";
  }

  let architecture = "Unknown";

  if (
    ua.includes("Win64") ||
    ua.includes("x86_64") ||
    ua.includes("x64")
  ) {
    architecture = "64-bit";
  } else if (
    ua.includes("Win32") ||
    ua.includes("i686")
  ) {
    architecture = "32-bit";
  }

  // Match server.py's Unknown (bot) category
  if (browser === "Unknown") browser = "Unknown (bot)";
  if (os === "Unknown") os = "Unknown (bot)";
  if (architecture === "Unknown") architecture = "Unknown (bot)";

  return { browser, version, os, architecture };
}

function formatEstDate(date: Date): string {
  const estOffsetMs = 5 * 60 * 60 * 1000;
  return new Date(date.getTime() - estOffsetMs)
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, " EST");
}

function convertUtcDateToEst(value: unknown): unknown {
  if (typeof value !== "string") return value;

  const isUtcSuffix = value.endsWith(" UTC");
  const isIsoUtc = /^\d{4}-\d{2}-\d{2}T.*Z$/.test(value);
  if (!isUtcSuffix && !isIsoUtc) return value;

  const utcDate = isUtcSuffix
    ? value.replace(" ", "T").replace(/ UTC$/, "Z")
    : value;
  const date = new Date(utcDate);
  return Number.isNaN(date.getTime()) ? value : formatEstDate(date);
}

// Insert one visitor into D1
async function saveVisitor(env: Env, visitor: Record<string, unknown>) {
  const result = await env.DB.prepare(`
    INSERT INTO visitors (
      visitor_id,
      ip,
      browser,
      browser_version,
      operating_system,
      architecture,
      platform_version_hint,
      language,
      referrer,
      page,
      date,
      location,
      geolocation,
      geo_accuracy,
      platform
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    visitor.visitor_id ?? null,
    visitor.ip ?? null,
    visitor.browser ?? null,
    visitor.browser_version ?? null,
    visitor.operating_system ?? null,
    visitor.architecture ?? null,
    visitor.platform_version_hint ?? null,
    visitor.language ?? null,
    visitor.referer ?? visitor.referrer ?? null,
    visitor.page ?? null,
    convertUtcDateToEst(visitor.date ?? null),
    visitor.location ?? null,
    serializeGeolocation(visitor.geolocation),
    parseGeoAccuracy(visitor.geo_accuracy) ??
      getLegacyGeolocationAccuracy(visitor.geolocation),
    visitor.platform ?? null
  ).run();

  return result.meta.changes;
}

// Check for the visitor_id cookie
function getVisitorId(request: Request): string | null {
  const cookies = request.headers.get("Cookie") || "";

  const match = cookies.match(/(?:^|;\s*)visitor_id=([^;]+)/);

  return match ? match[1] : null;
}

function parseGeolocation(value: unknown): {
  latitude: number;
  longitude: number;
} | null {
  const parsedValue = parseStoredGeolocation(value);
  if (!parsedValue || typeof parsedValue !== "object") return null;

  const coordinates = parsedValue as Record<string, unknown>;
  const { latitude, longitude } = coordinates;

  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return { latitude, longitude };
}

function parseGeoAccuracy(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function parseStoredGeolocation(value: unknown): unknown {
  if (typeof value !== "string") return value;

  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function getLegacyGeolocationAccuracy(value: unknown): number | null {
  const parsedValue = parseStoredGeolocation(value);
  if (!parsedValue || typeof parsedValue !== "object") return null;

  return parseGeoAccuracy(
    (parsedValue as Record<string, unknown>).accuracy
  );
}

function serializeGeolocation(value: unknown): string | null {
  const coordinates = parseGeolocation(value);
  return coordinates ? JSON.stringify(coordinates) : null;
}

// Check whether a request is for a page rather than a static asset
function isPageRequest(path: string): boolean {
  if (path.startsWith("/api/")) return false;

  const assetExtensions =
    /\.(css|js|mjs|json|xml|txt|ico|png|jpg|jpeg|gif|svg|webp|avif|woff2?|ttf|otf|eot|mp4|webm|mp3|pdf|zip|map)$/i;

  return !assetExtensions.test(path);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // ------------------------------------
    // SAVE A VISITOR'S BROWSER-APPROVED GEOLOCATION
    // ------------------------------------
    if (url.pathname === "/api/geolocation") {
      if (request.method !== "POST") {
        return Response.json({ error: "Use POST." }, { status: 405 });
      }

      if (request.headers.get("Origin") !== url.origin) {
        return Response.json({ error: "Same-origin requests only." }, {
          status: 403,
          headers: { "Cache-Control": "no-store" }
        });
      }

      const visitorId = getVisitorId(request);
      if (!visitorId) {
        return Response.json({ error: "Visitor cookie is missing." }, {
          status: 401,
          headers: { "Cache-Control": "no-store" }
        });
      }

      try {
        const body = await request.json() as {
          geolocation?: unknown;
          geo_accuracy?: unknown;
        } | null;
        if (!body || typeof body !== "object") {
          return Response.json({ error: "Invalid request body." }, {
            status: 400,
            headers: { "Cache-Control": "no-store" }
          });
        }

        const geolocation = parseGeolocation(body.geolocation);
        const geoAccuracy = parseGeoAccuracy(body.geo_accuracy) ??
          getLegacyGeolocationAccuracy(body.geolocation);

        if (!geolocation || geoAccuracy === null) {
          return Response.json({ error: "Invalid geolocation data." }, {
            status: 400,
            headers: { "Cache-Control": "no-store" }
          });
        }

        const result = await env.DB.prepare(`
          UPDATE visitors
          SET geolocation = ?, geo_accuracy = ?
          WHERE visitor_id = ?
        `).bind(
          JSON.stringify(geolocation),
          geoAccuracy,
          visitorId
        ).run();

        if (result.meta.changes === 0) {
          return Response.json({ error: "Visitor record was not found." }, {
            status: 404,
            headers: { "Cache-Control": "no-store" }
          });
        }

        return Response.json({ success: true }, {
          headers: { "Cache-Control": "no-store" }
        });
      } catch (error) {
        console.error("Unable to save visitor geolocation to D1:", error);
        return Response.json({
          error: "Unable to save geolocation.",
          details: error instanceof Error ? error.message : String(error)
        }, { status: 500, headers: { "Cache-Control": "no-store" } });
      }
    }

    // ------------------------------------
    // PUBLIC, PRIVACY-SAFE VISITOR STATISTICS
    // ------------------------------------
    // Return only fields required by data.js. Never expose IP addresses,
    // visitor IDs, referrers, or language headers through this endpoint.
    if (url.pathname === "/api/visitor-stats") {
      if (request.method !== "GET") {
        return Response.json(
          { error: "Use GET." },
          { status: 405, headers: { "Cache-Control": "no-store" } }
        );
      }

      try {
        const result = await env.DB.prepare(`
          SELECT browser, operating_system, architecture, page, date
          FROM visitors
          ORDER BY rowid ASC
        `).all();

        return Response.json(result.results ?? [], {
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          }
        });
      } catch (error) {
        console.error("Unable to read visitor statistics from D1:", error);
        return Response.json(
          {
            error: "Unable to read visitor statistics.",
            details: error instanceof Error ? error.message : String(error)
          },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    // Return only aggregate preferred-language counts, not raw visitor headers.
    if (url.pathname === "/api/language-stats") {
      if (request.method !== "GET") {
        return Response.json(
          { error: "Use GET." },
          { status: 405, headers: { "Cache-Control": "no-store" } }
        );
      }

      try {
        const result = await env.DB.prepare(`
          SELECT preferred_language AS language, COUNT(*) AS total
          FROM (
            SELECT CASE
              WHEN language IS NULL
                OR TRIM(language) = ''
                OR LOWER(TRIM(language)) = 'unknown'
              THEN 'Unknown'
              ELSE COALESCE(
                NULLIF(
                  TRIM(SUBSTR(language, 1, INSTR(language || ',', ',') - 1)),
                  ''
                ),
                'Unknown'
              )
            END AS preferred_language
            FROM visitors
          )
          GROUP BY preferred_language
          ORDER BY total DESC
        `).all();

        return Response.json(result.results ?? [], {
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          }
        });
      } catch (error) {
        console.error("Unable to read language statistics from D1:", error);
        return Response.json(
          {
            error: "Unable to read language statistics.",
            details: error instanceof Error ? error.message : String(error)
          },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    // ------------------------------------
    // IMPORT EXISTING VISITORS FROM GITHUB
    // ------------------------------------

    if (url.pathname === "/api/import-visitors") {
      if (request.method !== "POST") {
        return Response.json(
          { error: "Use POST to run the import." },
          { status: 405 }
        );
      }

      if (
        request.headers.get("Authorization") !==
        `Bearer ${env.IMPORT_TOKEN}`
      ) {
        return Response.json(
          { error: "Unauthorized." },
          { status: 401 }
        );
      }

      try {
        const githubURL =
          "https://raw.githubusercontent.com/isthistaken3/Website/refs/heads/main/visitors.json";

        const githubResponse = await fetch(githubURL);

        if (!githubResponse.ok) {
          return Response.json(
            { error: "Could not download JSON from GitHub." },
            { status: 502 }
          );
        }

        const visitors = await githubResponse.json() as Record<string, unknown>[];

        if (!Array.isArray(visitors)) {
          return Response.json(
            { error: "GitHub JSON is not an array." },
            { status: 400 }
          );
        }

        const existing = await env.DB
          .prepare("SELECT COUNT(*) AS total FROM visitors")
          .first<{ total: number }>();

        if (existing && existing.total > 0) {
          return Response.json({
            error: "Import cancelled. The visitors table is not empty.",
            existing_records: existing.total
          }, { status: 409 });
        }

        const batchSize = 50;
        let imported = 0;

        for (let i = 0; i < visitors.length; i += batchSize) {
          const chunk = visitors.slice(i, i + batchSize);

          const statements = chunk.map(visitor =>
            env.DB.prepare(`
              INSERT INTO visitors (
                visitor_id, ip, browser, browser_version,
                operating_system, architecture,
                platform_version_hint, language,
                referrer, page, date, location, geolocation,
                geo_accuracy
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(
              visitor.visitor_id == null ? null : String(visitor.visitor_id),
              visitor.ip == null ? null : String(visitor.ip),
              visitor.browser == null ? null : String(visitor.browser),
              visitor.browser_version == null ? null : String(visitor.browser_version),
              visitor.operating_system == null ? null : String(visitor.operating_system),
              visitor.architecture == null ? null : String(visitor.architecture),
              visitor.platform_version_hint == null ? null : String(visitor.platform_version_hint),
              visitor.language == null ? null : String(visitor.language),
              visitor.referer == null && visitor.referrer == null
                ? null
                : String(visitor.referer ?? visitor.referrer),
              visitor.page == null ? null : String(visitor.page),
              visitor.date == null ? null : String(convertUtcDateToEst(visitor.date)),
              visitor.location == null ? null : String(visitor.location),
              serializeGeolocation(visitor.geolocation),
              parseGeoAccuracy(visitor.geo_accuracy) ??
                getLegacyGeolocationAccuracy(visitor.geolocation)
            )
          );

          await env.DB.batch(statements);
          imported += chunk.length;
        }

        return Response.json({
          success: true,
          message: "Visitor import completed.",
          imported
        });

      } catch (error) {
        return Response.json({
          success: false,
          error: error instanceof Error ? error.message : String(error)
        }, { status: 500 });
      }
    }

    // ------------------------------------
    // RECEIVE VISITORS FROM LOCAL SERVER.PY
    // ------------------------------------

    if (url.pathname === "/api/add-visitor") {
      if (request.method !== "POST") {
        return Response.json({ error: "Use POST." }, { status: 405 });
      }

      if (
        request.headers.get("Authorization") !==
        `Bearer ${env.IMPORT_TOKEN}`
      ) {
        return Response.json({ error: "Unauthorized." }, { status: 401 });
      }

      try {        
        const visitor = await request.json() as Record<string, unknown>;

        // This request comes from the local Python server.
        visitor.platform = "local";

        const changes = await saveVisitor(env, visitor);

        return Response.json({
          success: true,
          message: "Visitor saved to D1.",
          rows_written: changes
        });

      } catch (error) {
        return Response.json({
          success: false,
          error: error instanceof Error ? error.message : String(error)
        }, { status: 500 });
      }
    }

    // Receive geolocation updates from the local Python server.
    if (url.pathname === "/api/update-geolocation") {
      if (request.method !== "POST") {
        return Response.json({ error: "Use POST." }, { status: 405 });
      }

      if (
        !env.IMPORT_TOKEN ||
        request.headers.get("Authorization") !==
        `Bearer ${env.IMPORT_TOKEN}`
      ) {
        return Response.json({ error: "Unauthorized." }, { status: 401 });
      }

      try {
        const body = await request.json() as {
          visitor_id?: unknown;
          geolocation?: unknown;
          geo_accuracy?: unknown;
        } | null;
        if (!body || typeof body !== "object") {
          return Response.json({ error: "Invalid request body." }, {
            status: 400
          });
        }

        const visitorId = body.visitor_id;
        const geolocation = parseGeolocation(body.geolocation);
        const geoAccuracy = parseGeoAccuracy(body.geo_accuracy) ??
          getLegacyGeolocationAccuracy(body.geolocation);

        if (
          typeof visitorId !== "string" ||
          !/^[a-f0-9]{32}$/i.test(visitorId) ||
          !geolocation ||
          geoAccuracy === null
        ) {
          return Response.json({ error: "Invalid visitor or geolocation data." }, {
            status: 400
          });
        }

        const result = await env.DB.prepare(`
          UPDATE visitors
          SET geolocation = ?, geo_accuracy = ?
          WHERE visitor_id = ?
        `).bind(
          JSON.stringify(geolocation),
          geoAccuracy,
          visitorId
        ).run();

        if (result.meta.changes === 0) {
          return Response.json({ error: "Visitor record was not found." }, {
            status: 404
          });
        }

        return Response.json({ success: true });
      } catch (error) {
        return Response.json({
          success: false,
          error: error instanceof Error ? error.message : String(error)
        }, { status: 500 });
      }
    }

    // ------------------------------------
    // OTHER API REQUESTS
    // ------------------------------------

    if (url.pathname.startsWith("/api/")) {
      const result = await env.DB
        .prepare("SELECT 1 AS ok")
        .first();

      return Response.json(result);
    }

    // ------------------------------------
    // AUTOMATIC CLOUDFLARE VISITOR TRACKING
    // ------------------------------------

    if (
      request.method === "GET" &&
      isPageRequest(url.pathname)
    ) {
      let visitorId = getVisitorId(request);
      let newVisitor = false;

      if (!visitorId) {
        visitorId = crypto.randomUUID().replace(/-/g, "");
        newVisitor = true;
      }

      if (newVisitor) {
        const ua = request.headers.get("User-Agent") || "Unknown";

        const {
          browser,
          version,
          os,
          architecture
        } = identifyBrowser(ua);

        const visitor = {
          visitor_id: visitorId,
          ip: request.headers.get("CF-Connecting-IP") || "Unknown",
          browser,
          browser_version: version,
          operating_system: os,
          architecture,
          platform_version_hint:
            request.headers.get("Sec-CH-UA-Platform-Version") || "Not provided",
          language:
            request.headers.get("Accept-Language") || "Unknown",
          referer:
            request.headers.get("Referer") || "Direct",
          page: url.pathname,
          date: formatEstDate(new Date()),
          location: null,
          geolocation: null,
          geo_accuracy: null,
          platform: "Cloudflare"
        };

        try {
          const changes = await saveVisitor(env, visitor);

          if (changes > 0) {
            // Only set the cookie after D1 successfully records the visitor
            const response = await env.ASSETS.fetch(request);

            const finalResponse = new Response(response.body, response);

            finalResponse.headers.append(
              "Set-Cookie",
              `visitor_id=${visitorId}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`
            );

            return finalResponse;
          }

        } catch (error) {
          console.error("D1 visitor recording failed:", error);
        }
      }
    }

    // ------------------------------------
    // SERVE THE WEBSITE
    // ------------------------------------

    return env.ASSETS.fetch(request);
  },
};
