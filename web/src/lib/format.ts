// How sizes, rates and times are shown across the pages.

export const size = (b: number) =>
  b >= 1e12 ? (b / 1e12).toFixed(2) + " TB" : b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.round(b / 1e3) + " KB";

export const rate = (b: number) => (b >= 1e6 ? (b / 1e6).toFixed(1) + " MB/s" : Math.round(b / 1e3) + " KB/s");

export const clock = (t: number) => new Date(t * 1000).toLocaleString();

export const count = (n: number, one: string) => `${n} ${n === 1 ? one : one + "s"}`;
