export interface Sizes {
  bytes: number;
  gzipBytes: number;
}
export interface Totals {
  chunks: string[];
  lazyChunks: string[];
  totalBytes: number;
  totalGzipBytes: number;
  totalWithLazyBytes: number;
  totalWithLazyGzipBytes: number;
}
export interface Metafile {
  outputs: Record<
    string,
    { bytes?: number; imports?: { path: string; kind: string; external?: boolean }[] }
  >;
}
export function entryTotals(
  metafile: Metafile,
  entry: string,
  sizeOf: (path: string) => Sizes,
  dir?: string,
): Totals;
export function typesGraph(
  entries: Record<string, string>,
  read: (file: string) => string | undefined,
  typesDir?: string,
): Record<string, { files: number; bytes: number; list: string[] }>;
