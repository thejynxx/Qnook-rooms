// Chat text clean-up. Chat is always shown as plain text; this only removes characters that break layout.

/** Code points that count towards the chat length limit. */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

/**
 * Normalises chat text: Unicode NFC, tabs to spaces, other control characters removed
 * (newlines kept), at most two blank lines in a row, and trimmed.
 */
export function cleanChatText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\u2028\u2029\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
