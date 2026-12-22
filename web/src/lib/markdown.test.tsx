import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from './markdown';

afterEach(cleanup);
const html = (text: string) => render(<Markdown text={text} />).container;

describe('Markdown', () => {
  it('renders bold and both list kinds', () => {
    const el = html('Try **Dal Makhani**:\n- one\n- **two**\n\n3. three\n4. four');
    expect([...el.querySelectorAll('strong')].map((n) => n.textContent)).toEqual(['Dal Makhani', 'two']);
    expect(el.querySelectorAll('ul li')).toHaveLength(2);
    expect(el.querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(el.querySelectorAll('ol li')).toHaveLength(2);
  });
  it('never turns text into HTML, links or images', () => {
    const attack = '<img src=x onerror="alert(1)"> **<script>alert(1)</script>** [pay](javascript:alert(1))';
    const el = html(attack);
    expect(el.querySelectorAll('img, script, a')).toHaveLength(0);
    expect(el.textContent).toBe(attack.replaceAll('**', ''));
  });
  it('leaves an unfinished bold as typed while a reply is streaming', () => {
    expect(html('Rated **4.').textContent).toBe('Rated **4.');
  });
});
