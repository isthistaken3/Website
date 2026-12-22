
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  IMPORT_TOKEN: string;
}

const workerNavigationHistory = new Map<string, number[]>();

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function calculateUaBotScore(ua: string): { score: number; reasons: string[] } {
  const normalized = (ua || "").trim();
  if (!normalized || /^unknown$/i.test(normalized)) {
    return { score: 30, reasons: ["missing_user_agent"] };
  }
  if (/googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|applebot|facebookexternalhit|twitterbot|crawler|spider|headlesschrome|phantomjs/i.test(normalized)) {
    return { score: 100, reasons: ["user_agent=crawler"] };
  }
  if (/python-requests|curl|wget|scrapy|httpclient|libwww-perl/i.test(normalized)) {
    return { score: 100, reasons: ["user_agent=automated_client"] };
  }
  return { score: 0, reasons: [] };
}

function calculateNavigationScore(visitorId: string, now: number): { score: number; reasons: string[] } {
  const timestamps = workerNavigationHistory.get(visitorId) ?? [];
  timestamps.push(now);
  const recent = timestamps.filter(timestamp => timestamp >= now - 10_000);
  workerNavigationHistory.set(visitorId, recent);
  const inTwoSeconds = recent.filter(timestamp => timestamp >= now - 2_000).length;
  if (inTwoSeconds >= 20) {
    return { score: 100, reasons: ["high_navigation_frequency"] };
  }
  if (recent.length >= 10) {
    return { score: 30, reasons: ["repeated_scraping_pattern"] };
  }
  return { score: 0, reasons: [] };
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

// Insert a new visitor or increment an existing visitor's visit count.
async function saveVisitor(env: Env, visitor: Record<string, unknown>) {
  const rawIp = typeof visitor.ip === "string" ? visitor.ip.trim() : "";
  const ip = rawIp && rawIp.toLowerCase() !== "unknown"
    ? rawIp.toLowerCase()
    : rawIp || null;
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
      platform,
      bot_score,
      detection_reasons,
      visits
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(ip) WHERE ip IS NOT NULL AND ip <> '' AND ip <> 'Unknown'
    DO UPDATE SET
      visits = COALESCE(visitors.visits, 1) + 1,
      location = COALESCE(visitors.location, excluded.location),
      geolocation = COALESCE(visitors.geolocation, excluded.geolocation),
      geo_accuracy = COALESCE(visitors.geo_accuracy, excluded.geo_accuracy),
      bot_score = CASE
        WHEN excluded.bot_score IS NULL THEN visitors.bot_score
        WHEN visitors.bot_score IS NULL THEN excluded.bot_score
        WHEN excluded.bot_score > visitors.bot_score THEN excluded.bot_score
        ELSE visitors.bot_score
      END,
      detection_reasons = CASE
        WHEN excluded.detection_reasons IS NULL OR excluded.detection_reasons = '' THEN visitors.detection_reasons
        WHEN visitors.detection_reasons IS NULL OR visitors.detection_reasons = '' THEN excluded.detection_reasons
        WHEN excluded.bot_score > COALESCE(visitors.bot_score, 0) THEN excluded.detection_reasons
        ELSE visitors.detection_reasons
      END
    ON CONFLICT(visitor_id) DO UPDATE SET
      visits = COALESCE(visitors.visits, 1) + 1,
      location = COALESCE(visitors.location, excluded.location),
      geolocation = COALESCE(visitors.geolocation, excluded.geolocation),
      geo_accuracy = COALESCE(visitors.geo_accuracy, excluded.geo_accuracy),
      bot_score = CASE
        WHEN excluded.bot_score IS NULL THEN visitors.bot_score
        WHEN visitors.bot_score IS NULL THEN excluded.bot_score
        WHEN excluded.bot_score > visitors.bot_score THEN excluded.bot_score
        ELSE visitors.bot_score
      END,
      detection_reasons = CASE
        WHEN excluded.detection_reasons IS NULL OR excluded.detection_reasons = '' THEN visitors.detection_reasons
        WHEN visitors.detection_reasons IS NULL OR visitors.detection_reasons = '' THEN excluded.detection_reasons
        WHEN excluded.bot_score > COALESCE(visitors.bot_score, 0) THEN excluded.detection_reasons
        ELSE visitors.detection_reasons
      END
    RETURNING visits
  `).bind(
    visitor.visitor_id ?? null,
    ip,
    visitor.browser ?? null,
    visitor.browser_version ?? null,
    visitor.operating_system ?? null,
    visitor.architecture ?? null,
    visitor.platform_version_hint ?? null,
    visitor.language ?? null,
    visitor.referer ?? visitor.referrer ?? null,
    visitor.page ?? null,
    convertUtcDateToEst(visitor.date ?? null),
    serializeLocation(visitor.location),
    serializeGeolocation(visitor.geolocation),
    parseGeoAccuracy(visitor.geo_accuracy) ??
      getLegacyGeolocationAccuracy(visitor.geolocation),
    visitor.platform ?? null,
    typeof visitor.bot_score === "number"
      ? clampScore(visitor.bot_score)
      : null,
    typeof visitor.detection_reasons === "string"
      ? visitor.detection_reasons
      : null
  ).first<{ visits: number }>();

  return result?.visits ?? null;
}

// Check for the visitor_id cookie
function getVisitorId(request: Request): string | null {
  const cookies = request.headers.get("Cookie") || "";

  const match = cookies.match(/(?:^|;\s*)visitor_id=([^;]+)/);

  return match && /^[a-f0-9]{32}$/i.test(match[1]) ? match[1] : null;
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

function serializeLocation(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  return null;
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

    // Browser-side bot signal associated with the existing visitor cookie.
    if (url.pathname === "/api/bot-detection") {
      if (request.method !== "POST") {
        return Response.json({ error: "Use POST." }, { status: 405 });
      }
      if (request.headers.get("Origin") !== url.origin) {
        return Response.json({ error: "Same-origin requests only." }, { status: 403 });
      }
      const visitorId = getVisitorId(request);
      if (!visitorId) {
        return Response.json({ error: "Visitor cookie is missing." }, { status: 401 });
      }
      try {
        const body = await request.json() as {
          webdriver?: unknown;
          javascript_confirmed?: unknown;
        } | null;
        const webdriver = body?.webdriver === true;
        const javascriptConfirmed = body?.javascript_confirmed === true;
        let newScore = webdriver ? 100 : 0;
        let newReasons = webdriver ? "webdriver=true" : "";

        if (javascriptConfirmed && !webdriver) {
          newScore = Math.max(0, newScore - 10);
        }

        const existing = await env.DB.prepare(`
          SELECT bot_score, detection_reasons
          FROM visitors
          WHERE visitor_id = ?
        `).bind(visitorId).first<{ bot_score: number | null; detection_reasons: string | null }>();

        const existingScore = typeof existing?.bot_score === "number"
          ? clampScore(existing.bot_score)
          : 0;
        const existingReasons = existing?.detection_reasons?.trim() || "";
        let finalScore = Math.max(existingScore, newScore);
        let finalReasons = existingReasons;
        if (webdriver) {
          finalScore = 100;
          finalReasons = existingReasons
            ? `${existingReasons}; webdriver=true`
            : "webdriver=true";
        } else if (javascriptConfirmed) {
          finalScore = existingScore === 100
            ? 100
            : clampScore(existingScore - 10);
        }

        await env.DB.prepare(`
          UPDATE visitors
          SET bot_score = ?, detection_reasons = ?
          WHERE visitor_id = ?
        `).bind(finalScore, finalReasons || null, visitorId).run();

        return Response.json({
          success: true,
          bot_score: finalScore
        });
      } catch (error) {
        return Response.json({
          success: false,
          error: error instanceof Error ? error.message : String(error)
        }, { status: 500 });
      }
    }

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
    if (url.pathname === "/api/bot-score-stats") {
      if (request.method !== "GET") {
        return Response.json(
          { error: "Use GET." },
          { status: 405, headers: { "Cache-Control": "no-store" } }
        );
      }
      try {
        const result = await env.DB.prepare(`
          SELECT
            CASE
              WHEN bot_score IS NULL THEN 'Missing'
              WHEN bot_score BETWEEN 0 AND 20 THEN '0-20'
              WHEN bot_score BETWEEN 21 AND 40 THEN '21-40'
              WHEN bot_score BETWEEN 41 AND 60 THEN '41-60'
              WHEN bot_score BETWEEN 61 AND 80 THEN '61-80'
              WHEN bot_score BETWEEN 81 AND 100 THEN '81-100'
            END AS score_range,
            SUM(COALESCE(visits, 1)) AS visitor_count
          FROM visitors
          WHERE bot_score IS NOT NULL
          GROUP BY score_range
          ORDER BY MIN(bot_score)
        `).all();
        return Response.json(result.results ?? [], {
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          }
        });
      } catch (error) {
        console.error("Unable to read bot-score statistics from D1:", error);
        return Response.json(
          { error: "Unable to read bot-score statistics." },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    if (url.pathname === "/api/visitor-stats") {
      if (request.method !== "GET") {
        return Response.json(
          { error: "Use GET." },
          { status: 405, headers: { "Cache-Control": "no-store" } }
        );
      }

      try {
        const result = await env.DB.prepare(`
          SELECT browser, operating_system, architecture, page, date, visits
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

    // Globe details are read directly from the existing D1 visitor records.
    if (url.pathname === "/api/visitor-globe") {
      if (request.method !== "GET") {
        return Response.json(
          { error: "Use GET." },
          { status: 405, headers: { "Cache-Control": "no-store" } }
        );
      }

      try {
        const result = await env.DB.prepare(`
          SELECT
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
            platform,
            visits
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
        console.error("Unable to read visitor globe data from D1:", error);
        return Response.json(
          {
            error: "Unable to read visitor globe data.",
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
          SELECT preferred_language AS language, SUM(visits) AS total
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
            END AS preferred_language,
            COALESCE(visits, 1) AS visits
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
        if (
          typeof visitor.visitor_id !== "string" ||
          !/^[a-f0-9]{32}$/i.test(visitor.visitor_id)
        ) {
          return Response.json({ error: "Invalid visitor ID." }, {
            status: 400
          });
        }

        // This request comes from the local Python server.
        visitor.platform = "local";

        const visits = await saveVisitor(env, visitor);

        return Response.json({
          success: true,
          message: "Visitor visit recorded in D1.",
          inserted: visits === 1,
          visits
        });

      } catch (error) {
        return Response.json({
          success: false,
          error: error instanceof Error ? error.message : String(error)
        }, { status: 500 });
      }
    }

    // Receive browser bot-detection updates from the local Python server.
    if (url.pathname === "/api/update-bot-detection") {
      if (request.method !== "POST") {
        return Response.json({ error: "Use POST." }, { status: 405 });
      }
      if (
        !env.IMPORT_TOKEN ||
        request.headers.get("Authorization") !== `Bearer ${env.IMPORT_TOKEN}`
      ) {
        return Response.json({ error: "Unauthorized." }, { status: 401 });
      }
      try {
        const body = await request.json() as {
          visitor_id?: unknown;
          bot_score?: unknown;
          detection_reasons?: unknown;
          webdriver?: unknown;
          javascript_confirmed?: unknown;
        } | null;
        if (
          !body ||
          typeof body.visitor_id !== "string" ||
          !/^[a-f0-9]{32}$/i.test(body.visitor_id) ||
          typeof body.bot_score !== "number" ||
          !Number.isFinite(body.bot_score)
        ) {
          return Response.json({ error: "Invalid bot-detection data." }, { status: 400 });
        }
        const incomingScore = clampScore(body.bot_score);
        const incomingReasons = typeof body.detection_reasons === "string"
          ? body.detection_reasons
          : "";
        const webdriver = body.webdriver === true;
        const javascriptConfirmed = body.javascript_confirmed === true;
        const existing = await env.DB.prepare(`
          SELECT bot_score, detection_reasons
          FROM visitors
          WHERE visitor_id = ?
        `).bind(body.visitor_id).first<{ bot_score: number | null; detection_reasons: string | null }>();
        if (!existing) {
          return Response.json({ error: "Visitor record was not found." }, { status: 404 });
        }
        const existingScore = typeof existing.bot_score === "number"
          ? clampScore(existing.bot_score)
          : 0;
        const finalScore = webdriver || incomingScore === 100
          ? 100
          : javascriptConfirmed
            ? (existingScore === 100
              ? 100
              : clampScore(existingScore - 10))
            : Math.max(existingScore, incomingScore);
        const finalReasons = webdriver
          ? (incomingReasons
            ? `${existing.detection_reasons || ""}; ${incomingReasons}`.replace(/^; /, "")
            : existing.detection_reasons)
          : incomingScore === 100
            ? incomingReasons
            : (existing.detection_reasons || incomingReasons || null);
        await env.DB.prepare(`
          UPDATE visitors
          SET bot_score = ?, detection_reasons = ?
          WHERE visitor_id = ?
        `).bind(finalScore, finalReasons, body.visitor_id).run();
        return Response.json({ success: true });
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

      const ua = request.headers.get("User-Agent") || "Unknown";
      const uaBot = calculateUaBotScore(ua);
      const navigationBot = calculateNavigationScore(
        visitorId,
        Date.now()
      );
      let botScore = uaBot.score;
      let detectionReasons = uaBot.reasons.join("; ");
      if (navigationBot.score === 100) {
        botScore = 100;
        detectionReasons = navigationBot.reasons.join("; ");
      } else if (navigationBot.score > botScore) {
        botScore = navigationBot.score;
        detectionReasons = navigationBot.reasons.join("; ");
      }

      const {
        browser,
        version,
        os,
        architecture
      } = identifyBrowser(ua);

      const cf = request.cf;
      const latitude = Number(cf?.latitude);
      const longitude = Number(cf?.longitude);
      const cfCoordinates =
        Number.isFinite(latitude) &&
        latitude >= -90 &&
        latitude <= 90 &&
        Number.isFinite(longitude) &&
        longitude >= -180 &&
        longitude <= 180
          ? { latitude, longitude }
          : null;
      const cfLocation = cf
        ? {
            city: cf.city,
            region: cf.region,
            country: cf.country,
            country_code: cf.country,
            timezone: cf.timezone,
            source: "Cloudflare IP geolocation"
          }
        : null;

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
        location: cfLocation,
        geolocation: cfCoordinates,
        geo_accuracy: null,
        platform: "Cloudflare",
        bot_score: botScore,
        detection_reasons: detectionReasons || null
      };

      try {
        await saveVisitor(env, visitor);
      } catch (error) {
        console.error("D1 visitor recording failed:", error);
      }

      const response = await env.ASSETS.fetch(request);

      if (newVisitor) {
        const finalResponse = new Response(response.body, response);
        finalResponse.headers.append(
          "Set-Cookie",
          `visitor_id=${visitorId}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`
        );
        return finalResponse;
      }

      return response;
    }

    // ------------------------------------
    // SERVE THE WEBSITE
    // ------------------------------------

    return env.ASSETS.fetch(request);
  },
};
