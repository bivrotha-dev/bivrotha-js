import type { WireEvent } from "./types";

/** In-memory queue, mirrored to localStorage only while `persist` is true (consent granted). */
export class Queue {
  items: WireEvent[] = [];
  persist = false;
  constructor(
    private max: number,
    private key = "bvr_q",
  ) {}

  load(): void {
    try {
      const saved: WireEvent[] = JSON.parse(localStorage.getItem(this.key) ?? "[]");
      this.items = [...saved, ...this.items].slice(-this.max);
    } catch {
      // storage unavailable or corrupt: memory-only
    }
  }

  private save(): void {
    if (!this.persist) return;
    try {
      localStorage.setItem(this.key, JSON.stringify(this.items));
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
      localStorage.removeItem(this.key);
    } catch {
      // nothing to purge
    }
  }
}
