export const cleanText = (value: string): string => value.trim().replace(/\s+/g, ' ');
export const normalizeName = (value: string): string => cleanText(value).toLocaleLowerCase('en-US');
