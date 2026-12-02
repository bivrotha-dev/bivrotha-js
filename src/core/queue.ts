import type { WireEvent } from "./types";

const KEY = "bvr_q";

/** In-memory queue, mirrored to localStorage only while `persist` is true (consent granted). */
export class Queue {
  items: WireEvent[] = [];
  persist = false;
  constructor(private max: number) {}

  load(): void {
    try {
      const saved: WireEvent[] = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      this.items = [...saved, ...this.items].slice(-this.max);
    } catch {
      // storage unavailable or corrupt: memory-only
    }
  }

  private save(): void {
    if (!this.persist) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.items));
    } catch {
      // quota or blocked: memory-only
    }
  }

  push(e: WireEvent): void {
    this.items.push(e);
    if (this.items.length > this.max) this.items.splice(0, this.items.length - this.max);
    this.save();
  }

  take(n: number): WireEvent[] {
    return this.items.slice(0, n);
  }

  drop(n: number): void {
    this.items.splice(0, n);
    this.save();
  }

  purge(): void {
    this.items = [];
    try {
      localStorage.removeItem(KEY);
    } catch {
      // nothing to purge
    }
  }
}
