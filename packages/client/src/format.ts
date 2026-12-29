const UNITS: [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
/** 1만부터 K/M/B/T. 표시만 바꾸며 실제 값은 정수로 유지된다. */
export function num(v: number): string {
  if (v < 10000) return Math.floor(v).toLocaleString('en-US');
  for (const [n, u] of UNITS) if (v >= n) { const x = v / n; const d = x >= 100 ? 0 : x >= 10 ? 1 : 2; return (Math.floor(x * 10 ** d) / 10 ** d).toFixed(d) + u; }
  return String(v);
}
