import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import whole from "../../testdata/conformance.json" with { type: "json" };
import { createClient, SDK_NAME, SDK_VERSION } from "../../src/core/client";
import {
  compareVersions,
  noteSdkVersion,
  resetSdkVersionNotices,
  STABILITY_URL,
  sdkStatusOf,
} from "../../src/core/rules";

const granted = { status: () => "granted", subscribe: () => () => {} } as never;
const lines = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() });

describe("version guidance (DX-56)", () => {
  beforeEach(() => resetSdkVersionNotices());

  it("compares by number and puts a prerelease before its release", () => {
    expect(compareVersions("0.9.0", "0.10.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBe(-1);
    expect(compareVersions("2.0.0", "1.9.9")).toBe(1);
  });

  it("sdkStatusOf is ok without an entry and reads the three states with an entry", () => {
    const cfg = { sdkVersions: { "bivrotha-js": { minSupported: "0.2.0", recommended: "0.4.1" } } };
    expect(sdkStatusOf({}, "bivrotha-js", "0.1.0")).toEqual({
      name: "bivrotha-js",
      version: "0.1.0",
      status: "ok",
      minSupported: null,
      recommended: null,
    });
    expect(sdkStatusOf(cfg, "bivrotha-js", "0.1.0").status).toBe("below_min_supported");
    expect(sdkStatusOf(cfg, "bivrotha-js", "0.3.0").status).toBe("update_recommended");
    expect(sdkStatusOf(cfg, "bivrotha-js", "0.4.1").status).toBe("ok");
    expect(sdkStatusOf(cfg, "bivrotha-node", "0.0.1").status).toBe("ok");
  });

  it("logs each code once per process, with the message and the stability page", () => {
    const out = { warn: vi.fn(), info: vi.fn() };
    const cfg = {
      sdkVersions: { "bivrotha-js": { minSupported: "0.2.0", message: "Please update" } },
    };
    const st = sdkStatusOf(cfg, "bivrotha-js", "0.1.0");
    noteSdkVersion(cfg, st, out);
    noteSdkVersion(cfg, st, out);
    expect(out.warn).toHaveBeenCalledTimes(1);
    expect(out.info).not.toHaveBeenCalled();
    const line = String(out.warn.mock.calls[0]?.[0]);
    expect(line).toContain("sdk_below_min_supported");
    expect(line).toContain("Please update");
    expect(line).toContain(STABILITY_URL);
  });

  describe("in a client", () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    const serve = (cfg: unknown) =>
      fetchMock.mockImplementation(async (u: string) =>
        String(u).includes("/v1/sdk-config")
          ? new Response(JSON.stringify(cfg), { headers: { etag: '"1"' } })
          : new Response(null, { status: 202 }),
      );
    beforeEach(() => {
      localStorage.clear();
      fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("an outdated SDK logs one update line, sdkStatus() says so, and sending goes on", async () => {
      serve({ sdkVersions: { [SDK_NAME]: { recommended: "99.0.0", minSupported: "0.0.1" } } });
      const logger = lines();
      const c = createClient({
        propertyKey: "bvp_t",
        consent: granted,
        logger,
        flushIntervalMs: 1e6,
      });
      expect(c.sdkStatus().status).toBe("ok"); // before the config loads
      await c.ready();
      expect(c.sdkStatus()).toEqual({
        name: SDK_NAME,
        version: SDK_VERSION,
        status: "update_recommended",
        minSupported: "0.0.1",
        recommended: "99.0.0",
      });
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(String(logger.info.mock.calls[0]?.[1])).toContain("sdk_update_recommended");
      expect(logger.warn).not.toHaveBeenCalled();
      c.track("x");
      await c.flush();
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/v1/batch"))).toBe(true);
      c.destroy();
    });

    it("below the minimum warns once even when a second client loads the config", async () => {
      serve({ sdkVersions: { [SDK_NAME]: { minSupported: "99.0.0", message: "Old" } } });
      const logger = lines();
      const a = createClient({ propertyKey: "bvp_t", consent: granted, logger, name: "a" });
      await a.ready();
      const b = createClient({ propertyKey: "bvp_t", consent: granted, logger, name: "b" });
      await b.ready();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(String(logger.warn.mock.calls[0]?.[1])).toContain("sdk_below_min_supported");
      expect(b.sdkStatus().status).toBe("below_min_supported");
      a.destroy();
      b.destroy();
    });

    it("stays silent at debug: silent", async () => {
      serve({ sdkVersions: { [SDK_NAME]: { minSupported: "99.0.0" } } });
      const logger = lines();
      const c = createClient({ propertyKey: "bvp_t", consent: granted, logger, debug: "silent" });
      await c.ready();
      expect(logger.warn).not.toHaveBeenCalled();
      c.destroy();
    });
  });
});

type Case = {
  name: string;
  config: unknown;
  reloads: number;
  expect: {
    status: Record<string, unknown>;
    logs: number;
    codes: string[];
  };
};
const shared = (whole as unknown as { sdkVersions: { cases: Case[] } }).sdkVersions.cases;

describe("shared conformance: sdkVersions", () => {
  beforeEach(() => {
    resetSdkVersionNotices();
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());
  for (const c of shared) {
    it(c.name, async () => {
      const fill = (v: unknown) =>
        JSON.parse(JSON.stringify(v).replaceAll("$self", SDK_NAME).replaceAll("$own", SDK_VERSION));
      const fetchMock = vi.fn(async (u: string) =>
        String(u).includes("/v1/sdk-config")
          ? new Response(JSON.stringify(fill(c.config)))
          : new Response(null, { status: 202 }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const logger = lines();
      const c1 = createClient({ propertyKey: "bvp_t", consent: granted, logger });
      await c1.ready();
      // each further load of the config is one more client in this process
      const more = [];
      for (let i = 1; i < c.reloads; i++) {
        const n = createClient({ propertyKey: "bvp_t", consent: granted, logger, name: `r${i}` });
        await n.ready();
        more.push(n);
      }
      const seen = [...logger.warn.mock.calls, ...logger.info.mock.calls].map((a) => a.join(" "));
      expect(seen).toHaveLength(c.expect.logs);
      for (const code of c.expect.codes) expect(seen.join("\n")).toContain(code);
      expect(c1.sdkStatus()).toMatchObject({
        name: SDK_NAME,
        version: SDK_VERSION,
        ...fill(c.expect.status),
      });
      for (const x of [c1, ...more]) x.destroy();
    });
  }
});
