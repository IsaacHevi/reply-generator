/** `https://x.com/i/lists/2080965491783250357` -> `2080965491783250357` */
export function extractListId(input: string): string | null {
  const m = String(input).match(/(\d{6,})/);
  return m ? m[1] : null;
}
