export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let shortened = '';
  for (const character of text) {
    if (shortened.length + character.length >= max) break;
    shortened += character;
  }
  return `${shortened.trimEnd()}…`;
}
