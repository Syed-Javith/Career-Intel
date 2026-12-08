import { describe, expect, it } from 'vitest';
import { parseBlocks } from '../src/markdown.ts';

const item = (text: string, children: string[] = []) => ({ text, children });

describe('parseBlocks', () => {
  it('splits paragraphs on blank lines and keeps single line breaks', () => {
    expect(parseBlocks('One\nstill one\n\nTwo')).toEqual([
      { type: 'paragraph', text: 'One\nstill one' },
      { type: 'paragraph', text: 'Two' },
    ]);
  });

  it('reads a heading directly followed by a list (no blank line between)', () => {
    expect(parseBlocks('### Backend\n* **Node.js:** yes [S1]\n* SQL [S2]')).toEqual([
      { type: 'heading', text: 'Backend' },
      { type: 'list', ordered: false, start: 1, items: [item('**Node.js:** yes [S1]'), item('SQL [S2]')] },
    ]);
  });

  it('starts a list right after a paragraph line, and ends it at the next one', () => {
    expect(parseBlocks('Here is how:\n- one\n- two\nThat is all.')).toEqual([
      { type: 'paragraph', text: 'Here is how:' },
      { type: 'list', ordered: false, start: 1, items: [item('one'), item('two')] },
      { type: 'paragraph', text: 'That is all.' },
    ]);
  });

  it('separates numbered and bullet lists at the same level', () => {
    expect(parseBlocks('1. first\n2. second\n- other')).toEqual([
      { type: 'list', ordered: true, start: 1, items: [item('first'), item('second')] },
      { type: 'list', ordered: false, start: 1, items: [item('other')] },
    ]);
  });

  it('nests indented items under the item above', () => {
    expect(parseBlocks('* Gaps\n    * Kafka\n    * Spark\n* Strengths')).toEqual([
      { type: 'list', ordered: false, start: 1, items: [item('Gaps', ['Kafka', 'Spark']), item('Strengths')] },
    ]);
  });

  it('keeps one numbered list across blank lines, with tips nested under each question', () => {
    const text = '1. **Kubernetes:** Q one?\n    * **Tip:** t1\n\n2. **Go:** Q two?\n    * **Tip:** t2\n\nGood luck.';
    expect(parseBlocks(text)).toEqual([
      {
        type: 'list',
        ordered: true,
        start: 1,
        items: [item('**Kubernetes:** Q one?', ['**Tip:** t1']), item('**Go:** Q two?', ['**Tip:** t2'])],
      },
      { type: 'paragraph', text: 'Good luck.' },
    ]);
  });

  it('keeps the starting number of a list that does not start at 1', () => {
    expect(parseBlocks('3. third\n4. fourth')).toEqual([
      { type: 'list', ordered: true, start: 3, items: [item('third'), item('fourth')] },
    ]);
  });

  it('does not treat bold or italic text at the start of a line as a bullet', () => {
    expect(parseBlocks('**Summary:** good fit\n*"A quote"*')).toEqual([
      { type: 'paragraph', text: '**Summary:** good fit\n*"A quote"*' },
    ]);
  });

  it('handles an empty or half-streamed answer', () => {
    expect(parseBlocks('')).toEqual([]);
    expect(parseBlocks('### ')).toEqual([{ type: 'paragraph', text: '###' }]);
  });
});
