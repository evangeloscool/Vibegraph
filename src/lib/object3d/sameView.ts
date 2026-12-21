const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4)
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / ((a.length / 4) * 3);
};

/** Did the AI hand back the original view instead of the turned one? Three equally small RGBA pictures of the object alone. */
export function isSameView(result: ArrayLike<number>, original: ArrayLike<number>, turned: ArrayLike<number>): boolean {
  const toOriginal = apart(result, original),
    toTurned = apart(result, turned);
  return toOriginal < 30 && toOriginal < toTurned * 0.6;
}
