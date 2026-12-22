/**
 * Incremental parser for a server-sent event body read with fetch.
 * Network chunks can end anywhere, including inside a line or a CRLF pair.
 */
export function createSseParser(onData: (data: string) => void) {
  let buffer = '';
  let data: string[] = [];

  const flush = () => {
    if (data.length > 0) onData(data.join('\n'));
    data = [];
  };

  const line = (text: string) => {
    if (text === '') flush();
    else if (text.startsWith('data:')) data.push(text.slice(text[5] === ' ' ? 6 : 5));
    // Comments, ids and event names carry nothing the chat needs.
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      for (;;) {
        const end = buffer.search(/[\r\n]/);
        if (end === -1) return;
        const isCr = buffer[end] === '\r';
        // A trailing CR may be half of a CRLF, so wait for the next chunk.
        if (isCr && end === buffer.length - 1) return;
        const next = isCr && buffer[end + 1] === '\n' ? end + 2 : end + 1;
        const text = buffer.slice(0, end);
        buffer = buffer.slice(next);
        line(text);
      }
    },
    end() {
      if (buffer) line(buffer.replace(/\r$/, ''));
      buffer = '';
      flush();
    },
  };
}
