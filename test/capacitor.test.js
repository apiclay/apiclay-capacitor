import test from "node:test";
import assert from "node:assert/strict";
import {
  ApiClay,
  ApiClayCapacitorClient,
  ApiClayError,
  createCapacitorNativeFetch,
  detectCapacitorPlatform,
} from "../index.js";

test("Capacitor on web strictly requires web App ID and refuses silent ios/android fallback", () => {
  assert.equal(detectCapacitorPlatform("web"), "web");
  const client = new ApiClayCapacitorClient();
  assert.throws(
    () => client.start({ ios: "app_ios_only", android: "app_and_only", platform: "web" }),
    /missing App ID for Capacitor platform "web"/
  );
});

test("Capacitor on native iOS/Android requires and routes through CapacitorHttp to avoid WebView CORS deadlock", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const client = new ApiClayCapacitorClient();

  // Without CapacitorHttp or fetchImpl, fails loudly with actionable config error
  assert.throws(
    () => client.start({ ios: "app_cap_ios_1", android: "app_cap_and_1", platform: "ios" }),
    /requires CapacitorHttp/
  );

  const nativeCalls = [];
  const fakeCapacitorHttp = {
    async request(opts) {
      nativeCalls.push(opts);
      if (opts.url.endsWith("/v1/client-apps/device")) {
        assert.equal(opts.data.app_id, "app_cap_ios_1");
        return {
          status: 200,
          headers: { "Content-Type": "application/json" },
          data: { pass: "cap_pass_1", device_id: "dev_cap", expires_at: nowSec + 7 * 86400, per_second_limit: 50 },
        };
      }
      assert.equal(opts.headers.Authorization, "Bearer cap_pass_1");
      return {
        status: 200,
        headers: { "Content-Type": "application/json" },
        data: { items: [1, 2, 3] },
      };
    },
  };

  client.start({
    ios: "app_cap_ios_1",
    android: "app_cap_and_1",
    platform: "ios",
    capacitorHttp: fakeCapacitorHttp,
  });
  const data = await client.call("vendor/items", { q: "books" });
  assert.deepEqual(data, { items: [1, 2, 3] });
  assert.equal(nativeCalls.length, 2);
  assert.ok(nativeCalls[1].url.endsWith("/v1/api/vendor/items?q=books"));
  assert.equal(typeof createCapacitorNativeFetch, "function");
  assert.ok(ApiClayError);
  assert.equal(typeof ApiClay.stop, "function");
  client.stop();
});

test("Capacitor native client keeps valid pass on swap 429/503 with Retry-After backoff", async () => {
  let nowMs = 1_800_000_000_000;
  let regCalls = 0;
  let swapCalls = 0;

  const fakeCapacitorHttp = {
    async request(opts) {
      const nowSec = Math.floor(nowMs / 1000);
      if (opts.url.endsWith("/v1/client-apps/device")) {
        regCalls++;
        return {
          status: 200,
          headers: { "Content-Type": "application/json" },
          data: { pass: "cap_keep_1", device_id: "dev_cap_1", expires_at: nowSec + 12 * 3600, per_second_limit: 50 },
        };
      }
      if (opts.url.endsWith("/v1/client-apps/swap")) {
        swapCalls++;
        if (swapCalls === 1) {
          return {
            status: 429,
            headers: { "Content-Type": "application/json", "Retry-After": "60" },
            data: { code: "TRY_LATER", action: "keep_pass", keep_pass: true, retry_after: 60 },
          };
        }
        return {
          status: 200,
          headers: { "Content-Type": "application/json" },
          data: { pass: "cap_swapped_1", device_id: "dev_cap_1", expires_at: nowSec + 7 * 86400, per_second_limit: 50 },
        };
      }
      return {
        status: 200,
        headers: { "Content-Type": "application/json" },
        data: { auth: opts.headers.Authorization },
      };
    },
  };

  const client = new ApiClayCapacitorClient({ clockMs: () => nowMs, random: () => 0 }).start({
    ios: "app_cap_swap_1",
    platform: "ios",
    capacitorHttp: fakeCapacitorHttp,
  });

  assert.equal((await client.call("vendor/items")).auth, "Bearer cap_keep_1");
  assert.equal(regCalls, 1);

  // Swap 429 keeps pass & sets 60s cooldown.
  assert.equal((await client.call("vendor/items")).auth, "Bearer cap_keep_1");
  assert.equal(regCalls, 1);
  assert.equal(swapCalls, 1);

  // Inside 60s cooldown -> does not hit /swap again.
  nowMs += 30_000;
  assert.equal((await client.call("vendor/items")).auth, "Bearer cap_keep_1");
  assert.equal(swapCalls, 1);

  // Past 60s cooldown -> retries /swap -> succeeds with same device_id.
  nowMs += 30_000;
  assert.equal((await client.call("vendor/items")).auth, "Bearer cap_swapped_1");
  assert.equal(swapCalls, 2);
  assert.equal(regCalls, 1);
  client.stop();
});
