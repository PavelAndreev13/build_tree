import { endOfCharacters } from './characters.ts';

/** Descriptions are shown next to a name, so a long paragraph is cut. */
const MAX_LENGTH = 500;

/** The text as one line of at most MAX_LENGTH characters; a longer one is cut between two words and ends with "…". */
export function clipDoc(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (endOfCharacters(line, MAX_LENGTH) === line.length) return line;
  const limit = endOfCharacters(line, MAX_LENGTH - 1);
  const blank = line.lastIndexOf(' ', limit);
  return `${line.slice(0, blank > 0 ? blank : limit)}…`;
}
