import { pageViews } from "../autocapture/index";
import type { Attrs, RegisteredEvents, TrackFn } from "../core/types";

/** The part of an instance a plugin may use. */
export interface PluginHost {
  /** Typed by `Register["events"]` when the app declares it. */
  track: TrackFn<RegisteredEvents>;
  trait(traits: Attrs): void;
  getAnonymousId(): string;
  log: { warn(...a: unknown[]): void; debug(...a: unknown[]): void };
}

/**
 * An opt-in module. `setup` runs once the plugin is enabled (registered in code with `use()`, and
 * listed in the remote config `plugins` array when that array is present) and returns its teardown.
 */
export interface Plugin {
  name: string;
  setup(host: PluginHost): undefined | (() => void);
}

/** page_view on load and on SPA route changes (same as `autocapture.pageView`, as a plugin). */
export const pageViewPlugin = (): Plugin => ({
  name: "page-views",
  setup: (h) => pageViews((n, a) => h.track(n, a)),
});

/**
 * Uncaught errors and unhandled rejections as `$error` events: message, error name and the script
 * path only (no query string, no stack, which can carry user data). At most `max` per page.
 */
export const errorPlugin = (o: { max?: number } = {}): Plugin => ({
  name: "errors",
  setup(h) {
    let left = o.max ?? 20;
    const send = (name: string, message: string, source?: string) => {
      if (left-- <= 0) return;
      h.track("$error", {
        name,
        message: message.slice(0, 300),
        source: source ? new URL(source, location.href).pathname : undefined,
      });
    };
    const onErr = (e: ErrorEvent) =>
      send((e.error as Error | undefined)?.name ?? "Error", e.message, e.filename || undefined);
    const onRej = (e: PromiseRejectionEvent) => {
      const r = e.reason as Error | undefined;
      send(r?.name ?? "UnhandledRejection", String(r?.message ?? r));
    };
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
  },
});

/**
 * Links a session replay tool: `getUrl` returns the replay URL for the current session (e.g.
 * `() => LogRocket.sessionURL`). Sent once as the `$replay_url` trait when available.
 */
export const replayLinkPlugin = (
  getUrl: () => string | undefined | null,
  pollMs = 2000,
): Plugin => ({
  name: "replay-link",
  setup(h) {
    let sent = "";
    const check = () => {
      let u: string | null | undefined;
      try {
        u = getUrl();
      } catch {
        u = undefined; // the replay tool is not loaded yet
      }
      if (u && u !== sent) {
        sent = u;
        h.trait({ $replay_url: u });
      }
    };
    check();
    const t = setInterval(check, pollMs);
    return () => clearInterval(t);
  },
});

export interface Product {
  id: string;
  name?: string;
  price?: number;
  currency?: string;
  category?: string;
  quantity?: number;
}

/**
 * E-commerce: `[data-bv-product-id]` clicks become `product_clicked`; `[data-bv-add-to-cart]` clicks
 * (whose value is the product id) become `product_added`. Use `commerce(instance)` for explicit calls.
 */
export const ecommercePlugin = (): Plugin => ({
  name: "ecommerce",
  setup(h) {
    const on = (e: Event) => {
      const t = e.target as Element | null;
      const add = t?.closest?.("[data-bv-add-to-cart]");
      if (add) return h.track("product_added", { id: add.getAttribute("data-bv-add-to-cart") });
      const p = t?.closest?.("[data-bv-product-id]");
      if (p) h.track("product_clicked", { id: p.getAttribute("data-bv-product-id") });
    };
    document.addEventListener("click", on, { capture: true });
    return () => document.removeEventListener("click", on, { capture: true });
  },
});

/** Explicit e-commerce events with one naming convention (matches the tracking plan's commerce template). */
export function commerce(h: Pick<PluginHost, "track">) {
  return {
    productViewed: (p: Product) => h.track("product_viewed", { ...p }),
    productAdded: (p: Product) => h.track("product_added", { ...p }),
    productRemoved: (p: Product) => h.track("product_removed", { ...p }),
    checkoutStarted: (o: { value?: number; currency?: string; products: Product[] }) =>
      h.track("checkout_started", { ...o }),
    orderCompleted: (o: {
      orderId: string;
      value: number;
      currency: string;
      products: Product[];
    }) => h.track("order_completed", { ...o }),
    /**
     * The order was cancelled (MK-69): the conversions of that order id leave revenue, attribution
     * and recommendation signals, whichever event arrives first. Sent as `order_cancelled` with the
     * `order_id` attribute the platform matches on.
     */
    orderCancelled: (orderId: string, o: { reason?: string; cancelledBy?: string } = {}) =>
      h.track("order_cancelled", {
        order_id: orderId,
        ...(o.reason ? { reason: o.reason } : {}),
        ...(o.cancelledBy ? { cancelled_by: o.cancelledBy } : {}),
      }),
  };
}

/** Runs registered plugins, enabling and tearing down as the remote `plugins` list changes. */
export function pluginRunner(host: PluginHost) {
  const registered = new Map<string, Plugin>();
  const running = new Map<string, () => void>();
  let remote: string[] | undefined;

  const want = (name: string) => !remote || remote.includes(name);
  function sync() {
    for (const [name, p] of registered) {
      if (want(name) && !running.has(name)) {
        try {
          running.set(name, p.setup(host) ?? (() => {}));
        } catch (e) {
          host.log.warn("plugin failed", name, e);
        }
      } else if (!want(name) && running.has(name)) {
        stop(name);
      }
    }
  }
  function stop(name: string) {
    try {
      running.get(name)?.();
    } catch (e) {
      host.log.warn("plugin teardown failed", name, e);
    }
    running.delete(name);
  }
  return {
    use(p: Plugin) {
      if (registered.has(p.name)) stop(p.name);
      registered.set(p.name, p);
      sync();
    },
    setRemote(list: string[] | undefined) {
      remote = list;
      sync();
    },
    running: () => [...running.keys()],
    destroy() {
      for (const n of [...running.keys()]) stop(n);
      registered.clear();
    },
  };
}
