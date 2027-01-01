import { findTextLinks } from './textLinks';

const texts = (text: string) => findTextLinks(text).map((l) => text.slice(l.start, l.end));

describe('findTextLinks', () => {
  it('finds http, www and bare-domain links and adds https://', () => {
    const text = 'see https://a.com/x?y=1, www.b.org and jewelchat.net/privacy.';
    const links = findTextLinks(text);
    expect(texts(text)).toEqual(['https://a.com/x?y=1', 'www.b.org', 'jewelchat.net/privacy']);
    expect(links.map((l) => l.value)).toEqual([
      'https://a.com/x?y=1',
      'https://www.b.org',
      'https://jewelchat.net/privacy',
    ]);
    expect(links.every((l) => l.kind === 'url')).toBe(true);
  });

  it('keeps a closing bracket only when the URL opened one', () => {
    expect(texts('(see https://en.wikipedia.org/wiki/Foo_(bar))')).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
    expect(texts('(https://a.com)')).toEqual(['https://a.com']);
  });

  it('ignores file names, versions and email domains', () => {
    expect(findTextLinks('open file.txt, v1.2.3, mail me@example.com')).toEqual([]);
  });

  it('finds phone numbers in common formats', () => {
    const text = 'Call +91 90000 00004 or 98765-43210, (022) 2345 6789 or 9876543210.';
    const links = findTextLinks(text);
    expect(texts(text)).toEqual([
      '+91 90000 00004',
      '98765-43210',
      '(022) 2345 6789',
      '9876543210',
    ]);
    expect(links.map((l) => l.value)).toEqual([
      '+919000000004',
      '9876543210',
      '02223456789',
      '9876543210',
    ]);
    expect(links.every((l) => l.kind === 'phone')).toBe(true);
  });

  it('skips short numbers, long ids and digits inside links or words', () => {
    expect(findTextLinks('OTP 888888, order 12345678901234567, year 2026')).toEqual([]);
    expect(texts('https://a.com/9876543210 ab9876543210')).toEqual(['https://a.com/9876543210']);
  });

  it('returns links in text order', () => {
    const text = '9876543210 then a.com';
    expect(findTextLinks(text).map((l) => l.kind)).toEqual(['phone', 'url']);
  });
});
