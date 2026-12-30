// Chat-list previews of Jewel AI answers: Markdown becomes one plain line.
import { aiPreviewText, previewText } from './aiPreview';

const ANSWER = "Sure! Here's the table.\n\n### Cities\n\n| City | People |\n| --- | --- |\n| Mumbai | 21 |\n\n**Bold** and `code`";

describe('aiPreviewText', () => {
  it('drops Markdown markers and joins everything onto one line', () => {
    const line = aiPreviewText(ANSWER);
    expect(line).not.toMatch(/###|\||\*\*|`|\n/);
    expect(line).toContain("Sure! Here's the table.");
    expect(line).toContain('Cities');
    expect(line).toContain('Mumbai · 21');
    expect(line).toContain('Bold and code');
  });
});

describe('previewText', () => {
  it('converts only a message with a model', () => {
    expect(previewText('**hi**', 'deepseek')).toBe('hi');
    expect(previewText('**hi**', null)).toBe('**hi**');
    expect(previewText('**hi**', undefined)).toBe('**hi**');
    expect(previewText(null, 'deepseek')).toBeNull();
  });
});
