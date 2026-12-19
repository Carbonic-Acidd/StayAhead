/** "CS 3500 Object-Oriented Design" → code "CS 3500", title "Object-Oriented Design". No code: the whole name is the title. */
export function splitName(name: string): { code: string | null; title: string } {
  const m = name.match(/^([A-Z]{2,5} ?\d{4}[A-Z]?)\b[\s:–—-]*(.*)$/);
  return m && m[2] ? { code: m[1], title: m[2] } : { code: null, title: name };
}
