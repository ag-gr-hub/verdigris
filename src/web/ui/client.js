export const reconnectMessage = 'Open the URL printed by vg web to connect to this store.';

export function storeClient(token, unauthorized, request = fetch) {
  async function send(path, options) {
    if (!token) { unauthorized(); throw new Error(reconnectMessage); }
    const response = await request('/api/' + path, {
      ...options, credentials: 'omit', redirect: 'error',
      headers: { 'X-Verdigris-Token': token, ...(options.body && { 'Content-Type': 'application/json' }) }
    });
    if (response.status === 401) { unauthorized(); throw new Error(reconnectMessage); }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw Object.assign(new Error(body.error || 'Request failed (' + response.status + ').'), { status: response.status, body });
    }
    return response;
  }
  return {
    async json(path, method = 'GET', data) {
      return (await send(path, { method, body: JSON.stringify(data) })).json();
    },
    async events(signal, changed) {
      const response = await send('events', { signal });
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let end;
          while ((end = /\r?\n\r?\n/.exec(buffer))) {
            if (/^data: ?changed\r?$/m.test(buffer.slice(0, end.index))) changed();
            buffer = buffer.slice(end.index + end[0].length);
          }
        }
      } finally { reader.releaseLock(); }
    }
  };
}
