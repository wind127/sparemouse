// Use only on the disposable Calculator fixtures driven by windows-live.js.
export function displaysNumber(snapshot, n) {
  const results = snapshot.controls.filter(row => row.automationId === 'CalculatorResults');
  const candidates = results.length ? results : snapshot.controls.filter(row =>
    !row.ref && row.role !== 'Button' && !/button|expression/i.test(row.automationId ?? ''));
  return candidates.some(row => [row.value, row.label].some(s => {
    const text = s?.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    return text?.replace(/^Display\s+is\s+/i, '').replace(/[.,]$/, '') === String(n);
  }));
}
