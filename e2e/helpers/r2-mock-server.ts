import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

export interface R2MockObjectEntry {
  bucket: string;
  key: string;
  body: Buffer;
  contentType: string;
  updatedAt: string;
  etag: string;
}

export interface R2MockObjectSummary {
  bucket: string;
  key: string;
  fullPath: string;
  size: number;
  contentType: string;
  updatedAt: string;
}

export interface R2MockServerHandle {
  baseUrl: string;
  port: number;
  close: () => Promise<void>;
  putObject: (
    bucket: string,
    key: string,
    body: Buffer,
    contentType: string
  ) => void;
  listObjects: () => R2MockObjectSummary[];
  reset: () => void;
}

const DEFAULT_ALLOWED_HEADERS = [
  "content-type",
  "content-length",
  "authorization",
  "x-amz-acl",
  "x-amz-checksum-crc32",
  "x-amz-content-sha256",
  "x-amz-date",
  "x-amz-security-token",
  "x-amz-user-agent",
  "x-amz-*",
];

function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const requestedHeaders = req.headers["access-control-request-headers"];
  const allowedHeaderSet = new Set(DEFAULT_ALLOWED_HEADERS);
  if (typeof requestedHeaders === "string") {
    for (const header of requestedHeaders.split(",")) {
      const normalized = header.trim().toLowerCase();
      if (normalized) {
        allowedHeaderSet.add(normalized);
      }
    }
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "PUT, GET, HEAD, DELETE, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    Array.from(allowedHeaderSet).join(", ")
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "ETag, Content-Length, Content-Type, Accept-Ranges, Content-Range"
  );
  res.setHeader("Access-Control-Max-Age", "3600");
}

function parseBucketAndKey(
  pathname: string
): { bucket: string; key: string; storeKey: string } | null {
  const trimmed = pathname.replace(/^\/+/, "");
  const slashIndex = trimmed.indexOf("/");
  if (slashIndex <= 0 || slashIndex === trimmed.length - 1) {
    return null;
  }

  const rawBucket = trimmed.slice(0, slashIndex);
  const rawKey = trimmed.slice(slashIndex + 1);
  if (!rawBucket || !rawKey) {
    return null;
  }

  try {
    const bucket = decodeURIComponent(rawBucket);
    const key = rawKey
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    if (!bucket || !key || key.includes("..")) {
      return null;
    }
    return { bucket, key, storeKey: `${bucket}/${key}` };
  } catch {
    return null;
  }
}

async function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function computeEtag(body: Buffer): string {
  return `"${createHash("md5").update(body).digest("hex")}"`;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", String(json.length));
  res.setHeader("Cache-Control", "no-store");
  res.end(json);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sendS3NotFound(res: ServerResponse, key: string): void {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message><Key>${escapeXml(key)}</Key></Error>`;
  const body = Buffer.from(xml, "utf8");
  res.statusCode = 404;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Content-Length", String(body.length));
  res.end(body);
}

function parseByteRange(
  rangeHeader: string | undefined,
  totalLength: number
): { start: number; end: number } | null {
  if (!rangeHeader || totalLength === 0) {
    return null;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }
  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart && !rawEnd) {
    return null;
  }

  let start: number;
  let end: number;
  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return null;
    }
    start = Math.max(0, totalLength - suffixLength);
    end = totalLength - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : totalLength - 1;
  }

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start > end ||
    end >= totalLength
  ) {
    return null;
  }

  return { start, end };
}

/**
 * Start an in-memory HTTP server mimicking path-style S3/R2 object storage
 * for Playwright and integration QA runs.
 */
export async function startR2MockServer(
  port = 0
): Promise<R2MockServerHandle> {
  const store = new Map<string, R2MockObjectEntry>();

  const putObject = (
    bucket: string,
    key: string,
    body: Buffer,
    contentType: string
  ): void => {
    const normalizedType =
      contentType.split(";")[0]?.trim() || "application/octet-stream";
    store.set(`${bucket}/${key}`, {
      bucket,
      key,
      body,
      contentType: normalizedType,
      updatedAt: new Date().toISOString(),
      etag: computeEtag(body),
    });
  };

  const listObjects = (): R2MockObjectSummary[] =>
    Array.from(store.values()).map((entry) => ({
      bucket: entry.bucket,
      key: entry.key,
      fullPath: `${entry.bucket}/${entry.key}`,
      size: entry.body.length,
      contentType: entry.contentType,
      updatedAt: entry.updatedAt,
    }));

  const reset = (): void => {
    store.clear();
  };

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> => {
    try {
      applyCorsHeaders(req, res);

      const method = (req.method ?? "GET").toUpperCase();
      const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = requestUrl.pathname;

      if (method === "OPTIONS") {
        res.statusCode = 204;
        res.setHeader("Content-Length", "0");
        res.end();
        return;
      }

      if (method === "GET" && pathname === "/__qa/objects") {
        const objects = listObjects();
        sendJson(res, 200, {
          count: objects.length,
          keys: objects.map((item) => item.key),
          objects,
        });
        return;
      }

      if (method === "POST" && pathname === "/__qa/reset") {
        reset();
        sendJson(res, 200, { ok: true });
        return;
      }

      const target = parseBucketAndKey(pathname);
      if (!target) {
        sendJson(res, 400, { error: "Invalid bucket/key path" });
        return;
      }

      if (method === "PUT") {
        const body = await readRequestBody(req);
        if (!req.complete || res.destroyed || res.writableEnded) {
          return;
        }
        const rawContentType = req.headers["content-type"];
        const contentType =
          typeof rawContentType === "string" && rawContentType.trim().length > 0
            ? rawContentType
            : "application/octet-stream";

        putObject(target.bucket, target.key, body, contentType);
        const stored = store.get(target.storeKey);
        res.statusCode = 200;
        if (stored) {
          res.setHeader("ETag", stored.etag);
        }
        res.setHeader("Content-Length", "0");
        res.end();
        return;
      }

      if (method === "GET" || method === "HEAD") {
        const entry = store.get(target.storeKey);
        if (!entry) {
          if (method === "HEAD") {
            res.statusCode = 404;
            res.end();
            return;
          }
          sendS3NotFound(res, target.key);
          return;
        }

        res.setHeader("Content-Type", entry.contentType);
        res.setHeader("ETag", entry.etag);
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Cache-Control", "no-store");

        if (method === "HEAD") {
          res.statusCode = 200;
          res.setHeader("Content-Length", String(entry.body.length));
          res.end();
          return;
        }

        const rangeHeader =
          typeof req.headers.range === "string" ? req.headers.range : undefined;
        const range = parseByteRange(rangeHeader, entry.body.length);
        if (range) {
          const slice = entry.body.subarray(range.start, range.end + 1);
          res.statusCode = 206;
          res.setHeader(
            "Content-Range",
            `bytes ${range.start}-${range.end}/${entry.body.length}`
          );
          res.setHeader("Content-Length", String(slice.length));
          res.end(slice);
          return;
        }

        res.statusCode = 200;
        res.setHeader("Content-Length", String(entry.body.length));
        res.end(entry.body);
        return;
      }

      if (method === "DELETE") {
        store.delete(target.storeKey);
        res.statusCode = 204;
        res.setHeader("Content-Length", "0");
        res.end();
        return;
      }

      sendJson(res, 405, { error: `Method ${method} not supported` });
    } catch {
      if (res.destroyed || res.writableEnded) {
        return;
      }
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal mock R2 error" });
      } else {
        res.end();
      }
    }
  };

  const server: Server = createServer((req, res) => {
    void handleRequest(req, res);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
    throw new Error("Failed to determine bound port for R2 mock server");
  }

  const boundPort = address.port;
  const baseUrl = `http://127.0.0.1:${boundPort}`;

  const close = async (): Promise<void> => {
    server.closeAllConnections?.();
    await new Promise<void>((resolveClose, rejectClose) => {
      server.close((err) => {
        if (err) rejectClose(err);
        else resolveClose();
      });
    });
  };

  return {
    baseUrl,
    port: boundPort,
    close,
    putObject,
    listObjects,
    reset,
  };
}
