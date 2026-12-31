import {
  withActiveChatState,
  withMediaElement,
  withMediaExtrasElements,
  withMetaElement,
} from './receiptStanzas';
import { MESSAGE_META_NS } from './xmlHelpers';

// The real react-native-strophe (a sibling file: package) can't load under
// jest-expo's babel setup: a minimal stand-in for Strophe's $msg builder
// (c/t/up/tree) and serialize (single-quoted attributes, self-closing empties).
jest.mock('react-native-strophe', () => {
  interface MockNode {
    name: string;
    attrs: Record<string, string | number>;
    children: (MockNode | string)[];
    parent: MockNode | null;
  }
  const make = (
    name: string,
    attrs: Record<string, string | number> = {},
    parent: MockNode | null = null,
  ): MockNode => ({
    name,
    attrs,
    children: [],
    parent,
  });
  const builder = (root: MockNode) => {
    let cur = root;
    const api = {
      c(name: string, attrs?: Record<string, string | number>) {
        const n = make(name, attrs, cur);
        cur.children.push(n);
        cur = n;
        return api;
      },
      t(text: string) {
        cur.children.push(text);
        return api;
      },
      up() {
        cur = cur.parent ?? cur;
        return api;
      },
      tree: () => root,
    };
    return api;
  };
  const serialize = (n: MockNode | string): string => {
    if (typeof n === 'string') return n;
    const attrs = Object.entries(n.attrs)
      .map(([k, v]) => ` ${k}='${v}'`)
      .join('');
    return n.children.length
      ? `<${n.name}${attrs}>${n.children.map(serialize).join('')}</${n.name}>`
      : `<${n.name}${attrs}/>`;
  };
  return {
    $msg: (attrs: Record<string, string>) => builder(make('message', attrs)),
    Strophe: { serialize },
  };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { $msg, Strophe } = require('react-native-strophe') as {
  $msg: (attrs: Record<string, string>) => import('react-native-strophe').StropheBuilder;
  Strophe: { serialize(n: unknown): string };
};

describe('withMetaElement', () => {
  it('repeats the kind and forwarded flag as a child element, next to <body/> and <media/>', () => {
    let stanza = $msg({
      to: 'room@muclight.jewelchat.net',
      type: 'groupchat',
      id: '9',
      msgtype: '1',
      forwarded: '1',
    })
      .c('body', {})
      .t('Sticker');
    stanza = withMetaElement(stanza, { msgType: 1, isForwarded: true });
    stanza = withMediaElement(stanza, { msgType: 1, link: 'https://x/s.gif' });
    stanza = withActiveChatState(stanza);
    const xml = Strophe.serialize(stanza.tree());
    expect(xml).toContain(
      `<body>Sticker</body><meta xmlns='${MESSAGE_META_NS}' type='1' forwarded='1'/><media number='1' link='https://x/s.gif'/>`,
    );
  });

  it('leaves forwarded out when the message was not forwarded', () => {
    const stanza = withMetaElement($msg({ to: 'a@b' }).c('body', {}).t('hi'), {
      msgType: 0,
      isForwarded: false,
    });
    expect(Strophe.serialize(stanza.tree())).toContain(
      `<meta xmlns='${MESSAGE_META_NS}' type='0'/>`,
    );
  });
});

describe('withMediaExtrasElements', () => {
  it('adds the caption and album after <media/>, both in MESSAGE_META_NS', () => {
    let stanza = $msg({ to: 'room@muclight.jewelchat.net', type: 'groupchat', id: '12' })
      .c('body', {})
      .t('Goa!');
    stanza = withMediaElement(stanza, { msgType: 4, link: 'uploads/media/5/p.jpg' });
    stanza = withMediaExtrasElements(stanza, {
      caption: 'Goa!',
      album: { id: 'album-1', index: 0 },
    });
    expect(Strophe.serialize(stanza.tree())).toContain(
      `<media number='4' link='uploads/media/5/p.jpg'/><caption xmlns='${MESSAGE_META_NS}'>Goa!</caption><album xmlns='${MESSAGE_META_NS}' id='album-1' index='0'/>`,
    );
  });

  it('adds nothing for a lone photo with no caption', () => {
    const stanza = withMediaExtrasElements($msg({ to: 'a@b' }).c('body', {}).t('Photo'), {
      caption: null,
      album: null,
    });
    const xml = Strophe.serialize(stanza.tree());
    expect(xml).not.toContain('caption');
    expect(xml).not.toContain('album');
  });
});
