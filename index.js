/**
 * @apiclay/capacitor — ApiClay SDK for Capacitor (Ionic / Lovable mobile & web apps).
 *
 * Features:
 *   - Depends cleanly on "@apiclay/web" (no broken "../web/index.js" relative import).
 *   - Eliminates WebView CORS deadlock on native iOS/Android by automatically routing requests
 *     through native `Capacitor.Plugins.CapacitorHttp` (URLSession / HttpURLConnection) instead
 *     of browser WebView `fetch()`, which sends `Origin: capacitor://localhost` (rejected by the
 *     gateway for mobile App IDs).
 *   - On "web", strictly requires the `web` App ID (never silently falls back to `ios`/`android`).
 *   - Defaults to in-memory storage on native (avoiding plaintext WebView localStorage) with
 *     pluggable secure storage adapter support, plus `attestationProvider`, `stop()`, and `ApiClayError`.
 */
import { ApiClayClient, ApiClayError } from "@apiclay/web";

export { ApiClayClient, ApiClayError };

export function detectCapacitorPlatform(explicitPlatform) {
  if (explicitPlatform !== undefined && explicitPlatform !== null && String(explicitPlatform).trim() !== "") {
    const p = String(explicitPlatform).trim().toLowerCase();
    if (p === "ios" || p === "android" || p === "web") return p;
    throw new TypeError(`ApiClay: unsupported Capacitor platform "${explicitPlatform}"`);
  }
  const cap = globalThis.Capacitor;
  if (cap && typeof cap.getPlatform === "function") {
    const plat = String(cap.getPlatform() || "web").toLowerCase();
    if (plat === "ios" || plat === "android" || plat === "web") return plat;
  }
  return "web";
}

function makeHeadersMap(rawHeaders) {
  const map = new Map();
  if (rawHeaders && typeof rawHeaders === "object") {
    for (const [k, v] of Object.entries(rawHeaders)) {
      map.set(String(k).toLowerCase(), String(v));
    }
  }
  return {
    get(name) {
      const val = map.get(String(name).toLowerCase());
      return val === undefined ? null : val;
    },
    has(name) {
      return map.has(String(name).toLowerCase());
    },
  };
}

/**
 * Adapts Capacitor's native `CapacitorHttp.request` into a Fetch-compatible function so
 * native iOS/Android apps bypass WebView CORS restrictions.
 */
export function createCapacitorNativeFetch(capacitorHttp, timeoutMs = 30_000) {
  if (!capacitorHttp || typeof capacitorHttp.request !== "function") {
    throw new TypeError("CapacitorHttp plugin with request() is required on native iOS/Android");
  }
  return async function capacitorFetch(url, init = {}) {
    const method = String(init.method || "GET").toUpperCase();
    const headers = init.headers && typeof init.headers === "object" ? { ...init.headers } : {};
    let data = init.body;
    const contentType = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] || "";
    if (typeof data === "string" && contentType.toLowerCase().includes("application/json")) {
      try {
        data = JSON.parse(data);
      } catch (_) {}
    }

    const reqPromise = capacitorHttp.request({
      url: String(url),
      method,
      headers,
      data,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });

    let nativeRes;
    if (init.signal) {
      if (init.signal.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      nativeRes = await new Promise((resolve, reject) => {
        const onAbort = () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        };
        init.signal.addEventListener("abort", onAbort, { once: true });
        reqPromise.then(
          (res) => {
            init.signal.removeEventListener("abort", onAbort);
            resolve(res);
          },
          (err) => {
            init.signal.removeEventListener("abort", onAbort);
            reject(err);
          }
        );
      });
    } else {
      nativeRes = await reqPromise;
    }

    const status = Number(nativeRes?.status || 0);
    const resHeaders = makeHeadersMap(nativeRes?.headers);
    const rawData = nativeRes?.data;
    const textBody =
      rawData === undefined || rawData === null
        ? ""
        : typeof rawData === "string"
          ? rawData
          : JSON.stringify(rawData);

    const makeResponse = () => ({
      ok: status >= 200 && status < 300,
      status,
      headers: resHeaders,
      async text() {
        return textBody;
      },
      async json() {
        if (rawData !== null && typeof rawData === "object") return rawData;
        return JSON.parse(textBody);
      },
      async arrayBuffer() {
        return new TextEncoder().encode(textBody).buffer;
      },
      clone() {
        return makeResponse();
      },
    });
    return makeResponse();
  };
}

export class ApiClayCapacitorClient {
  constructor(options) {
    this._client = new ApiClayClient(options);
    this._platform = "";
  }

  get platform() {
    return this._platform;
  }

  start({
    ios,
    android,
    web,
    platform,
    baseUrl,
    appVersion,
    fetchImpl = null,
    capacitorHttp = null,
    timeoutMs = 30_000,
    maxRetries,
    allowInsecureHttp,
    storage,
    attestationProvider = null,
    attestationMode = "auto",
  } = {}) {
    const plat = detectCapacitorPlatform(platform);
    const appId = plat === "ios" ? ios : plat === "android" ? android : web;
    if (!appId) {
      const hint =
        plat === "web"
          ? ' Pass `web: "app_..."` (mobile iOS/Android App IDs cannot be used from browsers due to CORS).'
          : "";
      throw new Error(`ApiClay.start: missing App ID for Capacitor platform "${plat}".${hint}`);
    }

    let resolvedFetch = fetchImpl;
    if (!resolvedFetch && (plat === "ios" || plat === "android")) {
      const nativeHttp = capacitorHttp || globalThis.Capacitor?.Plugins?.CapacitorHttp;
      if (!nativeHttp || typeof nativeHttp.request !== "function") {
        throw new Error(
          `ApiClay.start: native Capacitor "${plat}" requires CapacitorHttp (enable plugins.CapacitorHttp in capacitor.config.ts) ` +
            "or a custom native fetchImpl so requests bypass WebView CORS."
        );
      }
      resolvedFetch = createCapacitorNativeFetch(nativeHttp, timeoutMs);
    }

    // Avoid plaintext WebView localStorage on native; default to memory unless caller supplies a secure store.
    const resolvedStorage = storage !== undefined ? storage : plat === "web" ? "session" : "memory";
    this._platform = plat;
    this._client.start({
      appId,
      baseUrl,
      appVersion,
      fetchImpl: resolvedFetch,
      timeoutMs,
      maxRetries,
      allowInsecureHttp,
      storage: resolvedStorage,
      attestationProvider,
      attestationMode,
    });
    return this;
  }

  stop() {
    this._client.stop();
  }

  call(route, params, options) {
    return this._client.call(route, params, options);
  }
}

export const ApiClay = new ApiClayCapacitorClient();
export default ApiClay;
