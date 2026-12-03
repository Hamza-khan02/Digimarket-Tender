/**
 * Server-Sent Events over a POST response (EventSource can only GET).
 * Ported from the DGMarket AI app: blocks separated by a blank line, `event:` names,
 * multi-line `data:`, comment lines (`: keep-alive`) ignored, malformed JSON dropped.
 */
export class SSEParser {
  constructor() {
    this.buffer = '';
  }

  /** Feeds decoded text; returns the complete events, `{ event, data }`. */
  push(text) {
    this.buffer += text.replace(/\r\n/g, '\n');
    const events = [];
    let cut = this.buffer.indexOf('\n\n');
    while (cut !== -1) {
      const block = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut + 2);
      const parsed = parseBlock(block);
      if (parsed) events.push(parsed);
      cut = this.buffer.indexOf('\n\n');
    }
    return events;
  }
}

function parseBlock(block) {
  let event = 'message';
  const data = [];
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!data.length) return null;
  try {
    return { event, data: JSON.parse(data.join('\n')) };
  } catch {
    return null;
  }
}

/** Async iterator over the events of a streaming fetch Response. */
export async function* readEvents(response, signal) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SSEParser();
  try {
    for (;;) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;
      for (const event of parser.push(decoder.decode(value, { stream: true }))) yield event;
    }
    for (const event of parser.push(`${decoder.decode()}\n\n`)) yield event;
  } finally {
    reader.releaseLock?.();
  }
}
