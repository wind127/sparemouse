import assert from 'node:assert/strict';
import test from 'node:test';
import { displaysNumber } from './windows-calculator.js';

test('Calculator reads the result field even when it has an action or formatted UIA text', () => {
  const field = { role: 'Text', automationId: 'CalculatorResults', ref: 'w21' };
  for (const label of ['Display is 7', 'Display is  \u200e7\u200e', '7.']) {
    assert.ok(displaysNumber({ controls: [{ ...field, label }] }, 7));
  }
  assert.ok(displaysNumber({ controls: [{ role: 'Text', value: '15' }] }, 15));
});

test('Calculator never accepts a keypad label, expression or stale value as the result', () => {
  const controls = [
    { role: 'Button', automationId: 'num7Button', label: '7' },
    { role: 'Text', automationId: 'CalculatorExpression', label: '7' },
    { role: 'Text', automationId: 'CalculatorResults', label: 'Display is 77' }
  ];
  assert.equal(displaysNumber({ controls }, 7), false);
  assert.equal(displaysNumber({ controls: [controls[0]] }, 7), false);
  assert.equal(displaysNumber({ controls: [controls[1]] }, 7), false);
});
