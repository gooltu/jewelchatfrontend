import { readMediaElement } from './xmlHelpers';

/** Stands in for the RN DOM polyfill, which returns '' for a missing attribute. */
function mediaElem(attrs: Record<string, string>): Element {
  return { getAttribute: (name: string) => attrs[name] ?? '' } as unknown as Element;
}

describe('readMediaElement', () => {
  it('reads a video: link, thumbnail and whole-ms duration', () => {
    expect(
      readMediaElement(
        mediaElem({ link: 'uploads/6/v.mp4', thumbnail: 'uploads/6/t.jpg', duration: '4688' }),
      ),
    ).toEqual({
      link: 'uploads/6/v.mp4',
      thumbnail: 'uploads/6/t.jpg',
      durationMs: 4688,
    });
  });

  it("treats the polyfill's '' for a missing attribute as absent (a photo has no duration)", () => {
    expect(readMediaElement(mediaElem({ link: 'uploads/6/p.jpg' }))).toEqual({
      link: 'uploads/6/p.jpg',
      thumbnail: null,
      durationMs: null,
    });
  });

  it('rounds a fractional duration from an older iOS sender and ignores junk', () => {
    expect(
      readMediaElement(mediaElem({ link: 'x', duration: '4688.333333333333' })).durationMs,
    ).toBe(4688);
    expect(readMediaElement(mediaElem({ link: 'x', duration: 'abc' })).durationMs).toBeNull();
  });

  it('handles a message with no <media/> element', () => {
    expect(readMediaElement(null)).toEqual({ link: null, thumbnail: null, durationMs: null });
  });
});
