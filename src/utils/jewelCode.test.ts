import { isJewelCode } from './jewelCode';
import { base64Url, jwt } from './jewelCode.testHelpers';

describe('isJewelCode', () => {
  it('accepts aud "jewel-code" as a string or in an array', () => {
    expect(isJewelCode(jwt({ aud: 'jewel-code', jewels: [1] }))).toBe(true);
    expect(isJewelCode(jwt({ aud: ['other', 'jewel-code'] }))).toBe(true);
  });

  it('rejects a missing or different audience', () => {
    expect(isJewelCode(jwt({ jewels: [1] }))).toBe(false);
    expect(isJewelCode(jwt({ aud: 'access' }))).toBe(false);
    expect(isJewelCode(jwt({ aud: ['access'] }))).toBe(false);
  });

  it('decodes padded lengths and URL-safe characters', () => {
    for (const filler of ['', 'x', 'xy', '?>?>~~']) {
      expect(isJewelCode(jwt({ aud: 'jewel-code', filler }))).toBe(true);
    }
  });

  it('rejects anything unparseable', () => {
    expect(isJewelCode(null)).toBe(false);
    expect(isJewelCode('')).toBe(false);
    expect(isJewelCode('batch-code')).toBe(false);
    expect(isJewelCode('a.!!!.c')).toBe(false);
    expect(isJewelCode(`a.${base64Url('not json')}.c`)).toBe(false);
    expect(isJewelCode(`a.${base64Url('"jewel-code"')}.c`)).toBe(false);
  });
});
