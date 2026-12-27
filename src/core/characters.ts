/** Limits on text are counted in characters as Unicode has them (code points), so that a cut never leaves half of one. */

/** Where the first `count` characters of the text end; the length of the text when it has no more than that. */
export function endOfCharacters(text: string, count: number): number {
  // No character takes more than two UTF-16 units, so a long text is not walked further than it has to be.
  if (text.length <= count) return text.length;
  let at = 0;
  for (let left = count; left > 0 && at < text.length; left--) at += text.codePointAt(at)! > 0xffff ? 2 : 1;
  return at;
}
