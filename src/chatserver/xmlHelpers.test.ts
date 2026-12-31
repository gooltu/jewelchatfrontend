import { MSG_TYPE } from '../types/chat';
import {
  MESSAGE_META_NS,
  readMediaElement,
  readMediaExtras,
  readMessageKind,
  readReplyElement,
} from './xmlHelpers';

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

/** A tiny DOM element: attributes plus direct children, searched like
 * getElementsByTagName (descendants) and with the polyfill's '' for a
 * missing attribute. */
interface FakeNode {
  tag: string;
  attrs?: Record<string, string>;
  children?: FakeNode[];
  text?: string;
}
function el(node: FakeNode): Element {
  const all = (n: FakeNode): FakeNode[] => (n.children ?? []).flatMap((c) => [c, ...all(c)]);
  return {
    getAttribute: (name: string) => node.attrs?.[name] ?? '',
    textContent: node.text ?? '',
    getElementsByTagName: (tag: string) =>
      all(node)
        .filter((c) => c.tag === tag)
        .map(el),
  } as unknown as Element;
}
const body = { tag: 'body' };

describe('readMessageKind', () => {
  it('reads a group sticker from <meta/>: the group server dropped msgtype and forwarded', () => {
    const msg = el({
      tag: 'message',
      attrs: { type: 'groupchat', id: '7' },
      children: [
        body,
        { tag: 'meta', attrs: { xmlns: MESSAGE_META_NS, type: '1', forwarded: '1' } },
        { tag: 'media', attrs: { number: '1', link: 'https://x/s.gif' } },
      ],
    });
    expect(readMessageKind(msg)).toEqual({ msgType: MSG_TYPE.STICKER, isForwarded: true });
  });

  it('falls back to <media number/> for group media from an app without <meta/>', () => {
    const msg = el({
      tag: 'message',
      attrs: { type: 'groupchat' },
      children: [body, { tag: 'media', attrs: { number: '4', link: 'uploads/5/p.jpg' } }],
    });
    expect(readMessageKind(msg)).toEqual({ msgType: MSG_TYPE.IMAGE, isForwarded: false });
  });

  it('reads the attributes of a 1:1 message from an app without <meta/>', () => {
    const msg = el({
      tag: 'message',
      attrs: { type: 'chat', msgtype: '2', forwarded: '1' },
      children: [body, { tag: 'media', attrs: { number: '2', link: 'https://x/g.gif' } }],
    });
    expect(readMessageKind(msg)).toEqual({ msgType: MSG_TYPE.GIF, isForwarded: true });
  });

  it('prefers <meta/> over the attributes and <media/>', () => {
    const msg = el({
      tag: 'message',
      attrs: { msgtype: '0' },
      children: [
        body,
        { tag: 'meta', attrs: { xmlns: MESSAGE_META_NS, type: '6' } },
        { tag: 'media', attrs: { number: '1' } },
      ],
    });
    expect(readMessageKind(msg).msgType).toBe(MSG_TYPE.VOICE);
  });

  it('is plain text when nothing says otherwise, and ignores junk or a foreign <meta/>', () => {
    expect(readMessageKind(el({ tag: 'message', children: [body] }))).toEqual({
      msgType: MSG_TYPE.TEXT,
      isForwarded: false,
    });
    const junk = el({
      tag: 'message',
      attrs: { msgtype: 'abc' },
      children: [
        body,
        { tag: 'meta', attrs: { xmlns: 'urn:other', type: '1', forwarded: '1' } },
        { tag: 'media', attrs: { number: '99' } },
      ],
    });
    expect(readMessageKind(junk)).toEqual({ msgType: MSG_TYPE.TEXT, isForwarded: false });
  });
});

describe('readReplyElement', () => {
  it('reads the quoted id and creator', () => {
    const msg = el({
      tag: 'message',
      children: [
        body,
        { tag: 'reply', attrs: { id: 'm9', creator: 'r1@muclight.jewelchat.net/7@jewelchat.net' } },
      ],
    });
    expect(readReplyElement(msg)).toEqual({
      id: 'm9',
      creator: 'r1@muclight.jewelchat.net/7@jewelchat.net',
    });
  });

  it('is null without a <reply/>, or with one missing id or creator', () => {
    expect(readReplyElement(el({ tag: 'message', children: [body] }))).toBeNull();
    expect(
      readReplyElement(
        el({ tag: 'message', children: [body, { tag: 'reply', attrs: { id: 'm9' } }] }),
      ),
    ).toBeNull();
  });
});

describe('readMediaExtras', () => {
  it('reads a caption and album from MESSAGE_META_NS children', () => {
    const msg = el({
      tag: 'message',
      children: [
        { tag: 'body', text: 'Goa!' },
        { tag: 'caption', attrs: { xmlns: MESSAGE_META_NS }, text: 'Goa!' },
        { tag: 'album', attrs: { xmlns: MESSAGE_META_NS, id: 'album-1', index: '2' } },
      ],
    });
    expect(readMediaExtras(msg)).toEqual({ caption: 'Goa!', album: { id: 'album-1', index: 2 } });
  });

  it('ignores a blank caption, an album with no id, and a bad index', () => {
    const msg = (album: Record<string, string>) =>
      el({
        tag: 'message',
        children: [
          { tag: 'caption', attrs: { xmlns: MESSAGE_META_NS }, text: '   ' },
          { tag: 'album', attrs: { xmlns: MESSAGE_META_NS, ...album } },
        ],
      });
    expect(readMediaExtras(msg({ index: '0' }))).toEqual({ caption: null, album: null });
    expect(readMediaExtras(msg({ id: 'a', index: '-1' })).album).toBeNull();
    expect(readMediaExtras(msg({ id: 'a', index: 'x' })).album).toBeNull();
  });

  it('ignores <caption/> and <album/> in another namespace (an older or foreign client)', () => {
    const msg = el({
      tag: 'message',
      children: [
        { tag: 'caption', text: 'hi' },
        { tag: 'album', attrs: { id: 'a', index: '0' } },
      ],
    });
    expect(readMediaExtras(msg)).toEqual({ caption: null, album: null });
  });
});
