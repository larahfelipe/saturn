export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let shortened = '';
  for (const character of text) {
    if (shortened.length + character.length >= max) break;
    shortened += character;
  }
  return `${shortened.trimEnd()}…`;
}
