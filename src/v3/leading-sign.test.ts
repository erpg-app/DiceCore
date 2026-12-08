import { describe, expect, test } from 'vitest';
import { rollRpgDice } from './engine.js';
import { normalizeRpgDiceNotation, parseNormalizedDiceInput } from './normalization.js';
import { resolveRollCountExpression } from './roll-count-expression.js';
import { rollMixedDice } from './systems/mixed.js';

describe('V3 leading sign', () => {
  test.each([
    ['-5+1d6', '-5+1d6'],
    ['-1d4+5', '-1d4+5'],
    ['-(1d6)', '-(1d6)'],
    ['+1d6', '1d6'],
    ['--1d6', '1d6'],
    ['---1d6', '-1d6'],
    ['+-1d6', '-1d6'],
    ['-+1d6', '-1d6'],
    [' - 2 + 1d6 ', '-2+1d6'],
    ['2#-1d6', '2#-1d6'],
    ['(1+1)#-1d6', '2#-1d6'],
  ])('keeps a leading minus as negation in %s', (input, expected) => {
    expect(normalizeRpgDiceNotation(input)).toBe(expected);
    expect(normalizeRpgDiceNotation(expected)).toBe(expected);
  });

  test.each([
    ['-5+1d1', -4],
    ['-1d1+5', 4],
    ['-(1d1)', -1],
    ['+1d1', 1],
    ['--1d1', 1],
    ['---1d1', -1],
    ['-(2d1+3)', -5],
  ])('rolls %s to its mathematical total', (input, total) => {
    expect(rollRpgDice(input).total).toBe(total);
  });

  test('negates every entry of a multi-roll', () => {
    const result = rollRpgDice('2#-1d1');

    expect(result.normalizedNotation).toBe('2#-1d1');
    expect(result.rolls.map((roll) => roll.total)).toEqual([-1, -1]);
    expect(result.total).toBe(-2);
  });

  test('negates entries after a computed multi-roll count', () => {
    const result = rollRpgDice('(3-1)#-1d1');

    expect(result.normalizedNotation).toBe('2#-1d1');
    expect(result.rolls.map((roll) => roll.total)).toEqual([-1, -1]);
    expect(result.total).toBe(-2);
  });

  test('accepts a negative operand inside a computed count', () => {
    expect(parseNormalizedDiceInput('-1+3#-1d1')).toMatchObject({
      notation: '-1d1',
      normalizedNotation: '2#-1d1',
      rollCount: 2,
      isMultiRoll: true,
    });
  });

  test('keeps the sign when a negative prefix cannot be a roll count', () => {
    expect(resolveRollCountExpression('-2')).toBe(-2);
    expect(resolveRollCountExpression('-(1d1)')).toBeNull();

    expect(parseNormalizedDiceInput('-2#1d6')).toMatchObject({
      comment: '1d6',
      notation: '-2',
      isMultiRoll: false,
    });
    expect(rollRpgDice('-2#1d6').total).toBe(-2);

    expect(parseNormalizedDiceInput('-(1d1)#1d6')).toMatchObject({
      comment: '1d6',
      notation: '-(1d1)',
      isMultiRoll: false,
    });
    expect(rollRpgDice('-(1d1)#1d6').total).toBe(-1);
  });

  test('keeps the sign through the mixed roller', () => {
    const result = rollMixedDice('-5+1d1');

    const [roll] = result.rolls;
    expect(result.notation).toBe('-5+1d1');
    expect(roll?.kind).toBe('generic');
    expect(roll?.kind === 'generic' ? roll.result.total : null).toBe(-4);
  });
});
