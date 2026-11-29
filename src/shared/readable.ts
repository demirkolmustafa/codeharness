/** Split a paragraph into its sentences. */
export const sentences = (text: string): string[] =>
  text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Agents sometimes hand the owner one long paragraph. Any plain paragraph of
 * more than three sentences is shown as a list of its sentences instead.
 * Headings, lists, tables, quotes and code are left exactly as written.
 */
export function readable(markdown: string): string {
  let inCode = false;
  return markdown
    .split(/\n{2,}/)
    .map((block) => {
      const fences = (block.match(/^```/gm) ?? []).length;
      const wasInCode = inCode;
      if (fences % 2 === 1) inCode = !inCode;
      if (wasInCode || fences > 0 || /^\s*([#>|]|[-*+] |\d+\. )/m.test(block)) return block;
      const lead = /^\*\*[^*]+\*\*:?\s*/.exec(block)?.[0] ?? '';
      const parts = sentences(block.slice(lead.length));
      if (parts.length <= 3) return block;
      return `${lead.trim()}${lead ? '\n\n' : ''}${parts.map((s) => `- ${s}`).join('\n')}`;
    })
    .join('\n\n');
}
