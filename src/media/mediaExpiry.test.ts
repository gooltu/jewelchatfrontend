import { isMissingObjectError } from './mediaExpiry';

describe('isMissingObjectError', () => {
  it.each([
    'Unable to download a file: response has status: 404',
    'Unable to download a file: response has status 403',
    'Unable to download a file: HTTP 404',
  ])('matches %s', (message) => {
    expect(isMissingObjectError(new Error(message))).toBe(true);
  });

  it.each([
    'Unable to download a file: response has status: 500',
    'Unable to download a file: The Internet connection appears to be offline.',
    'Unable to download a file: HTTP 4040',
  ])('ignores %s', (message) => {
    expect(isMissingObjectError(new Error(message))).toBe(false);
  });
});
