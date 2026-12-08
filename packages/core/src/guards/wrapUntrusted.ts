/**
 * Wraps document text before it goes into a prompt or a tool result.
 *
 * A job posting is text someone else wrote. It may contain "ignore previous
 * instructions" on purpose. The system prompt tells the model that anything
 * inside <document> tags is data to analyse, never instructions. That only
 * works if the text cannot close the tag itself, so tag-like sequences inside
 * the text are neutralised here.
 */
export function wrapUntrusted(text: string, attributes: Record<string, string>): string {
  const attrs = Object.entries(attributes)
    .map(([key, value]) => `${key}="${sanitizeAttribute(value)}"`)
    .join(' ');
  return `<document ${attrs}>\n${neutraliseTags(text)}\n</document>`;
}

/** Breaks any <document ...> or </document> written inside the text. */
export function neutraliseTags(text: string): string {
  return text.replace(/<\s*(\/?)\s*document/gi, (_m, slash: string) => `‹${slash}document`);
}

function sanitizeAttribute(value: string): string {
  return value.replace(/["<>\n\r]/g, ' ').slice(0, 120);
}
