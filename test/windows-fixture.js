export function nativeFixture() {
  const calls = [];
  const state = { calls, paused: true };
  state.open = async ({ onPause }) => {
    state.trigger = onPause;
    return {
      name: 'Windows · Cua Driver',
      list: async () => [{ key: 'secret-choice', pid: 77, title: 'Draft', app: 'Editor', canWrite: !state.readOnly }],
      async attach({ key, write, screen }) {
        if (key !== 'secret-choice') throw new Error('Invalid choice');
        state.paused = false;
        return { title: 'Draft', app: 'Editor', write, screen };
      },
      observe: async () => ({ controls: [{ role: 'Edit', ref: 'w1', label: 'Draft text', actions: ['fill'] }],
        title: 'Draft', image: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }),
      async act(action) {
        calls.push(action);
        if (state.pending) await state.pending;
        return { effect: state.effect || 'confirmed' };
      },
      suspend() { state.paused = true; },
      async resume() {
        if (state.blocked) throw new Error('Window in foreground');
        state.paused = false;
      },
      async close() { state.closed = true; },
    };
  };
  return state;
}
