import type { ReactNode } from 'react';

/** Bold only. Everything else, including HTML and links, stays as plain text. */
function inline(text: string): ReactNode[] {
  return text.split(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g).map((part, i) =>
    i % 2 === 1 ? <strong key={i}>{part}</strong> : part,
  );
}

type Block = { kind: 'p' | 'ul' | 'ol'; lines: string[]; start: number };

function parse(text: string): Block[] {
  const blocks: Block[] = [];
  let open = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      open = false;
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = /^(\d{1,3})[.)]\s+(.*)$/.exec(line);
    const kind = bullet ? 'ul' : numbered ? 'ol' : 'p';
    const content = bullet?.[1] ?? numbered?.[2] ?? line.replace(/^#{1,6}\s+/, '');
    const last = blocks.at(-1);
    // Blank lines between list items do not end the list.
    if (last?.kind === kind && (open || kind !== 'p')) last.lines.push(content);
    else blocks.push({ kind, lines: [content], start: Number(numbered?.[1] ?? 1) });
    open = true;
  }
  return blocks;
}

/** A small, safe markdown subset built from React nodes, never from an HTML string. */
export function Markdown({ text }: { text: string }) {
  return parse(text).map((block, i) => {
    if (block.kind === 'p') {
      return (
        <p key={i}>
          {block.lines.map((line, j) => (
            <span key={j}>{j > 0 && <br />}{inline(line)}</span>
          ))}
        </p>
      );
    }
    const items = block.lines.map((line, j) => <li key={j}>{inline(line)}</li>);
    return block.kind === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i} start={block.start}>{items}</ol>;
  });
}
