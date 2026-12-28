import { DOMParser } from '@xmldom/xmldom';
import { JEWEL_AI_NS, readJewelAiModel, withJewelAiElement } from './jewelAi';

// Minimal stand-in for Strophe's $msg builder (c/t/up/tree), as in
// receiptStanzas.test.ts: the real package can't load under jest.
jest.mock('react-native-strophe', () => {
  interface MockNode {
    name: string;
    attrs: Record<string, string>;
    children: (MockNode | string)[];
    parent: MockNode | null;
  }
  const make = (name: string, attrs: Record<string, string> = {}, parent: MockNode | null = null): MockNode => ({
    name,
    attrs,
    children: [],
    parent,
  });
  const builder = (root: MockNode) => {
    let cur = root;
    const api = {
      c(name: string, attrs?: Record<string, string>) {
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
  return { $msg: (attrs: Record<string, string>) => builder(make('message', attrs)), Strophe: { serialize } };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { $msg, Strophe } = require('react-native-strophe') as {
  $msg: (attrs: Record<string, string>) => import('react-native-strophe').StropheBuilder;
  Strophe: { serialize(n: unknown): string };
};

function parse(inner: string): Element {
  return new DOMParser().parseFromString(`<message type="groupchat"><body>hi</body>${inner}</message>`, 'text/xml')
    .documentElement as unknown as Element;
}

describe('withJewelAiElement', () => {
  it('adds <jewelai/> as a child next to <body/>, where MUC Light keeps it', () => {
    const stanza = withJewelAiElement($msg({ to: 'r@muclight.jewelchat.net', type: 'groupchat' }).c('body', {}).t('Answer'), 'llama');
    expect(Strophe.serialize(stanza.tree())).toContain(`<body>Answer</body><jewelai xmlns='${JEWEL_AI_NS}' model='llama'/>`);
  });
});

describe('readJewelAiModel', () => {
  it('reads the model', () => {
    expect(readJewelAiModel(parse(`<jewelai xmlns="${JEWEL_AI_NS}" model="deepseek"/>`))).toBe('deepseek');
  });

  it('is auto when the model is missing or odd', () => {
    expect(readJewelAiModel(parse(`<jewelai xmlns="${JEWEL_AI_NS}"/>`))).toBe('auto');
    expect(readJewelAiModel(parse(`<jewelai xmlns="${JEWEL_AI_NS}" model="&lt;b&gt;"/>`))).toBe('auto');
  });

  it('is null for a normal message or another namespace', () => {
    expect(readJewelAiModel(parse(''))).toBeNull();
    expect(readJewelAiModel(parse('<jewelai xmlns="urn:other" model="llama"/>'))).toBeNull();
  });
});
