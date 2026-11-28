/** True if a change under one path entry could touch what the other covers. An entry ending in "/" is a folder. */
export function pathsOverlap(a: string[], b: string[]): boolean {
  const norm = (e: string) => e.replace(/^\.\//, '').replace(/\*+$/, '');
  return a.some((x) =>
    b.some((y) => {
      const [p, q] = [norm(x), norm(y)];
      return p === q || (p.endsWith('/') && q.startsWith(p)) || (q.endsWith('/') && p.startsWith(q)) || p === '' || q === '';
    }),
  );
}
