import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  MessageBubble,
  ThemeProvider,
  hasWideBlocks,
  latexToReadable,
  markdownToPlainText,
  parseInline,
  parseMarkdown,
} from '@components/design-system';
import { AiAnswerText, aiAnswerContent, aiAnswerPlainText, aiAnswerPreview, openAnswerLink } from './AiAnswer';

/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

/** What a model's answer with every rich format looks like. */
const RICH = [
  '## Quadratic roots',
  '',
  'For $ax^2 + bx + c = 0$, use **the formula**:',
  '',
  '$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$',
  '',
  '> [!WARNING]',
  '> If $\\Delta < 0$ there are no real roots.',
  '',
  '```python',
  'def roots(a, b, c):',
  '    d = (b*b - 4*a*c) ** 0.5  # discriminant',
  '    return (-b + d) / (2*a), (-b - d) / (2*a)',
  '```',
  '',
  '| City | Rain (mm) |',
  '|:---|---:|',
  '| Mumbai | 2,400 |',
  '| Delhi | 790 |',
  '| Chennai | 1,400 |',
  '',
  '```stats',
  'Mean: 1,530 mm',
  'Wettest: Mumbai (2,400 mm)',
  '```',
  '',
  '1. First step',
  '   - nested *point*',
  '2. Second with `code`',
  '',
  '- [x] Done',
  '- [ ] Not yet, see [the docs](https://example.com/docs)',
  '',
  '---',
  'Bye ~~now~~!',
].join('\n');

beforeEach(() => jest.clearAllMocks());

describe('parseMarkdown', () => {
  it('finds every block kind in a rich answer', () => {
    const types = parseMarkdown(RICH).map((b) => b.type);
    expect(types).toEqual([
      'heading',
      'paragraph',
      'math',
      'callout',
      'code',
      'table',
      'stats',
      'list',
      'list',
      'rule',
      'paragraph',
    ]);
  });

  it('reads code fences, tables, callouts and task lists', () => {
    const blocks = parseMarkdown(RICH);
    const code = blocks.find((b) => b.type === 'code');
    expect(code).toMatchObject({ lang: 'python', open: false });
    expect(code?.type === 'code' && code.code.split('\n')).toHaveLength(3);

    const table = blocks.find((b) => b.type === 'table');
    expect(table).toMatchObject({ header: ['City', 'Rain (mm)'], align: ['left', 'right'] });
    // A label column plus a numeric one also gets bars.
    expect(table?.type === 'table' && table.chart?.map((b) => b.value)).toEqual([2400, 790, 1400]);

    expect(blocks.find((b) => b.type === 'callout')).toMatchObject({ variant: 'warning', title: null });
    expect(blocks.find((b) => b.type === 'stats')).toMatchObject({
      items: [
        { label: 'Mean', value: '1,530 mm' },
        { label: 'Wettest', value: 'Mumbai', note: '2,400 mm' },
      ],
    });
    const tasks = blocks.filter((b) => b.type === 'list')[1];
    expect(tasks?.type === 'list' && tasks.items.map((i) => i.checked)).toEqual([true, false]);
  });

  it('draws one chart when the answer has its own', () => {
    const table = '| City | Pop |\n|---|---:|\n| A | 3 |\n| B | 2 |\n| C | 1 |';
    const chart = '```chart\nA: 3\nB: 2\nC: 1\n```';
    const types = parseMarkdown(`${table}\n\n${chart}`).map((b) => (b.type === 'table' ? `table:${b.chart ? 'bars' : 'none'}` : b.type));
    expect(types).toEqual(['table:none', 'chart']);
    const [alone] = parseMarkdown(table);
    expect(alone.type === 'table' && alone.chart).toHaveLength(3);
  });

  it('nests lists by indentation', () => {
    const [list] = parseMarkdown('1. one\n   - a\n   - b\n2. two');
    expect(list).toMatchObject({ type: 'list', ordered: true, start: 1 });
    if (list.type !== 'list') throw new Error('not a list');
    expect(list.items).toHaveLength(2);
    expect(list.items[0].blocks[1]).toMatchObject({ type: 'list', ordered: false });
  });

  it('lets a list interrupt a paragraph, as models write them', () => {
    expect(parseMarkdown('Options:\n- tea\n- coffee').map((b) => b.type)).toEqual(['paragraph', 'list']);
  });

  it('keeps an unclosed fence open while it streams', () => {
    const [block] = parseMarkdown('```js\nconst a = 1;');
    expect(block).toMatchObject({ type: 'code', lang: 'js', open: true, code: 'const a = 1;' });
  });

  it('shows a table header as text until its --- row arrives', () => {
    expect(parseMarkdown('| a | b |').map((b) => b.type)).toEqual(['paragraph']);
    expect(parseMarkdown('| a | b |\n|---|--').map((b) => b.type)).toEqual(['table']);
  });

  it('never throws on any prefix of a streamed answer', () => {
    for (let i = 0; i <= RICH.length; i++) {
      expect(() => parseMarkdown(RICH.slice(0, i))).not.toThrow();
      expect(() => markdownToPlainText(RICH.slice(0, i))).not.toThrow();
    }
  });

  it('flags answers that need the full bubble width', () => {
    expect(hasWideBlocks(parseMarkdown('Just **text** and\n- a list'))).toBe(false);
    expect(hasWideBlocks(parseMarkdown('```\nx\n```'))).toBe(true);
    expect(hasWideBlocks(parseMarkdown('- item\n\n  ```\n  x\n  ```'))).toBe(true);
  });
});

describe('parseInline', () => {
  it('parses emphasis, code, links and maths', () => {
    expect(parseInline('**b** *i* ~~s~~ `c` [l](https://x.y) $x^2$ \\(y\\)')).toEqual([
      { type: 'strong', children: [{ type: 'text', text: 'b' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'i' }] },
      { type: 'text', text: ' ' },
      { type: 'strike', children: [{ type: 'text', text: 's' }] },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'c' },
      { type: 'text', text: ' ' },
      { type: 'link', url: 'https://x.y', children: [{ type: 'text', text: 'l' }] },
      { type: 'text', text: ' ' },
      { type: 'math', tex: 'x^2' },
      { type: 'text', text: ' ' },
      { type: 'math', tex: 'y' },
    ]);
  });

  it('leaves unmatched markers, money and snake_case alone', () => {
    expect(parseInline('**half')).toEqual([{ type: 'text', text: '**half' }]);
    expect(parseInline('`open')).toEqual([{ type: 'text', text: '`open' }]);
    expect(parseInline('costs $5 and $10')).toEqual([{ type: 'text', text: 'costs $5 and $10' }]);
    expect(parseInline('a_b_c and 2 * 3 * 4')).toEqual([{ type: 'text', text: 'a_b_c and 2 * 3 * 4' }]);
  });

  it('links bare URLs', () => {
    expect(parseInline('see https://jewelchat.app/help.')).toEqual([
      { type: 'text', text: 'see ' },
      { type: 'link', url: 'https://jewelchat.app/help', children: [{ type: 'text', text: 'https://jewelchat.app/help' }] },
      { type: 'text', text: '.' },
    ]);
  });
});

describe('latexToReadable', () => {
  it.each([
    ['x^2 + y^2 = r^2', 'x² + y² = r²'],
    ['\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', '(−b ± √(b² − 4ac))/2a'],
    ['\\frac{1}{2}', '1/2'],
    ['a_1 + a_{n}', 'a₁ + aₙ'],
    ['\\alpha \\le \\beta', 'α ≤ β'],
    ['\\sum_{i=1}^{n} i', '∑ᵢ₌₁ⁿ i'],
    ['\\text{speed} = 5\\,\\text{km/h}', 'speed = 5 km/h'],
    ['\\mathbb{R}', 'ℝ'],
    ['\\sqrt[3]{8} = 2', '∛8 = 2'],
    ['e^{i\\pi}', 'e^(iπ)'],
  ])('%s → %s', (tex, readable) => {
    expect(latexToReadable(tex)).toBe(readable);
  });

  it('copes with half-written input', () => {
    expect(latexToReadable('\\frac{1}{')).toBe('1/');
    expect(latexToReadable('\\sqrt{x + ')).toBe('√(x +)');
    expect(latexToReadable('x^')).toBe('x');
  });
});

describe('plain text', () => {
  it('drops the markup for copying', () => {
    expect(aiAnswerPlainText('## Hi\n\n**Bold** and [docs](https://a.b)\n\n- one\n- two\n\n$x^2$')).toBe(
      'Hi\n\nBold and docs (https://a.b)\n\n• one\n• two\n\nx²',
    );
  });

  it('makes a one-line preview', () => {
    expect(aiAnswerPreview('# Title\n\n- **a**\n- b')).toBe('Title • a • b');
  });
});

describe('AiAnswerText', () => {
  async function renderAnswer(text: string) {
    return await render(
      <ThemeProvider>
        <AiAnswerText testID="answer" text={text} />
      </ThemeProvider>,
    );
  }

  it('renders every format of a rich answer', async () => {
    await renderAnswer(RICH);
    expect(screen.getByText('Quadratic roots')).toBeTruthy();
    expect(screen.getByTestId('answer.math.0')).toHaveTextContent('x = (−b ± √(b² − 4ac))/2a');
    expect(screen.getByTestId('answer.callout.0.title')).toHaveTextContent('Warning');
    expect(screen.getByTestId('answer.code.0.code')).toHaveTextContent(/def roots\(a, b, c\):/);
    expect(screen.getByTestId('answer.table.0.row.2')).toHaveTextContent('Chennai1,400');
    expect(screen.getByTestId('answer.table.0.chart.bar.0')).toBeTruthy();
    expect(screen.getByTestId('answer.stats.0.tile.1')).toHaveTextContent('WettestMumbai2,400 mm');
    expect(screen.getByText('Done')).toBeTruthy();
  });

  it('copies a code block', async () => {
    await renderAnswer('```js\nconst a = 1;\n```');
    await fireEvent.press(screen.getByTestId('answer.code.0.copy'));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('const a = 1;');
    expect(screen.getByTestId('answer.code.0.copy')).toHaveTextContent('Copied');
  });

  it('hides Copy while the code is still streaming in', async () => {
    await renderAnswer('```js\nconst a');
    expect(screen.queryByTestId('answer.code.0.copy')).toBeNull();
    expect(screen.getByTestId('answer.code.0.code')).toHaveTextContent('const a');
  });

  it('opens web links only', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderAnswer('Read [the docs](https://example.com/docs).');
    await fireEvent.press(screen.getByText('the docs'));
    expect(open).toHaveBeenCalledWith('https://example.com/docs');
    open.mockClear();
    openAnswerLink('javascript:alert(1)');
    openAnswerLink('tel:123');
    expect(open).not.toHaveBeenCalled();
  });

  it('renders inside a message bubble as it streams', async () => {
    const { rerender } = await render(
      <ThemeProvider>
        <MessageBubble testID="msg" direction="incoming" content={aiAnswerContent('Here **is')} timestamp="9:41" />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('msg.markdown')).toHaveTextContent('Here **is');
    await rerender(
      <ThemeProvider>
        <MessageBubble testID="msg" direction="incoming" content={aiAnswerContent('Here **is** code:\n```ts\nlet x')} timestamp="9:41" />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('msg.markdown')).toHaveTextContent(/Here is code:/);
    expect(screen.getByTestId('msg.markdown.code.0.code')).toHaveTextContent('let x');
  });
});
