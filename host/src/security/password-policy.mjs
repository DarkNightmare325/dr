export const MIN_PASSWORD_LENGTH = 5;
export const MAX_PASSWORD_LENGTH = 1024;

export function isValidPasswordLength(value) {
  return typeof value === 'string'
    && Array.from(value).length >= MIN_PASSWORD_LENGTH
    && value.length <= MAX_PASSWORD_LENGTH
    && value.trim() !== '';
}
