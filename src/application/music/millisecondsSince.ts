export function millisecondsSince(start: number): number {
  return Math.round(performance.now() - start);
}
