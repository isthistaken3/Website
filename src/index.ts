// src/index.ts
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  IMPORT_TOKEN: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

// Import visitor history from GitHub into D1
if (url.pathname === "/api/import-visitors") {
  // Only accept POST requests
  if (request.method !== "POST") {
    return Response.json(
      { error: "Use POST to run the import." },
      { status: 405 }
    );
  }

  // Protect the import endpoint
  const token = request.headers.get("Authorization");

  if (token !== `Bearer ${env.IMPORT_TOKEN}`) {
    return Response.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }

  try {
    const githubURL =
      "https://raw.githubusercontent.com/isthistaken3/Website/refs/heads/main/visitors.json";

    // Download the JSON file
    const githubResponse = await fetch(githubURL);

    if (!githubResponse.ok) {
      return Response.json(
        { error: "Could not download JSON from GitHub." },
        { status: 502 }
      );
    }

    // Parse the JSON array
    const visitors = await githubResponse.json() as Record<string, unknown>[];

    if (!Array.isArray(visitors)) {
      return Response.json(
        { error: "GitHub JSON is not an array." },
        { status: 400 }
      );
    }

    // Make sure the table is empty before importing
    const existing = await env.DB
      .prepare("SELECT COUNT(*) AS total FROM visitors")
      .first<{ total: number }>();

    if (existing && existing.total > 0) {
      return Response.json(
        {
          error: "Import cancelled. The visitors table is not empty.",
          existing_records: existing.total
        },
        { status: 409 }
      );
    }

    // SQL statement used for every visitor
    const sql = `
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
        location
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    // Convert a JSON value into a SQLite-compatible value
    const getValue = (value: unknown) =>
      value == null ? null : String(value);

    // Prepare SQL statements in batches
    const batchSize = 50;
    let imported = 0;

    for (let i = 0; i < visitors.length; i += batchSize) {
      const chunk = visitors.slice(i, i + batchSize);

      const statements = chunk.map((visitor) => {
        return env.DB.prepare(sql).bind(
          getValue(visitor.visitor_id),
          getValue(visitor.ip),
          getValue(visitor.browser),
          getValue(visitor.browser_version),
          getValue(visitor.operating_system),
          getValue(visitor.architecture),
          getValue(visitor.platform_version_hint),
          getValue(visitor.language),

          // GitHub uses "referer"; D1 uses "referrer"
          getValue(visitor.referer ?? visitor.referrer),

          getValue(visitor.page),
          getValue(visitor.date),
          getValue(visitor.location)
        );
      });

      // Execute this batch
      await env.DB.batch(statements);

      imported += chunk.length;
    }

    return Response.json({
      success: true,
      message: "Visitor import completed.",
      imported: imported
    });

  } catch (error) {
    return Response.json(
      {
        success: false,
        error: error instanceof Error
          ? error.message
          : String(error),
      },
      { status: 500 }
    );
  }
}

// Add new visitor directly to D1
if (url.pathname === "/api/add-visitor") {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Use POST." },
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
    const visitor = await request.json() as Record<string, unknown>;

    const result = await env.DB.prepare(`
      INSERT INTO visitors (
        visitor_id, ip, browser, browser_version,
        operating_system, architecture,
        platform_version_hint, language,
        referrer, page, date, location
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      visitor.date ?? null,
      visitor.location ?? null
    ).run();

    return Response.json({
      success: true,
      message: "Visitor saved to D1.",
      rows_written: result.meta.changes
    });

  } catch (error) {
    return Response.json(
      {
        success: false,
        error: error instanceof Error
          ? error.message
          : String(error)
      },
      { status: 500 }
    );
  }
}

    if (url.pathname.startsWith("/api/")) {
      const result = await env.DB
        .prepare("SELECT 1 AS ok")
        .first();

      return Response.json(result);
    }

    return env.ASSETS.fetch(request);
  },
};

