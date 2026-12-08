import { describe, expect, test } from 'vitest';
import { rollRpgDice } from './engine.js';
import { omitNeutralTerms } from './neutralTerms.js';
import { parseDiceNotation } from './syntax/parser.js';
import { rollMixedDice } from './systems/mixed.js';

describe('omitNeutralTerms', () => {
  test.each([
    ['2d6+pool(0)', '2d6'],
    ['2d6-pool(0)+3', '2d6+3'],
    ['1d20+0', '1d20'],
    ['1d20-0', '1d20'],
    ['0+1d20', '1d20'],
    ['-0+1d8', '1d8'],
    ['1d20+(0)', '1d20'],
    ['1d20+0.0', '1d20'],
    ['1d20+0*5', '1d20'],
    ['1d20-0*-3', '1d20'],
    ['1d20*1', '1d20'],
    ['1*1d20', '1d20'],
    ['1d20/1', '1d20'],
    ['1d20^1', '1d20'],
    ['1d20**1', '1d20'],
    ['(1d6+2)*1', '(1d6+2)'],
    ['1d20+3-0+2', '1d20+3+2'],
    ['1d20+0+0', '1d20'],
    ['1d20*1*1+0', '1d20'],
    ['{1d6+0,2d4*1}kh1', '{1d6,2d4}kh1'],
    ['max(1d6+0,3*1)', 'max(1d6,3)'],
    ['floor(1d6/1)', 'floor(1d6)'],
    // A leading minus survives normalization as unary negation, as in the engine.
    ['-(1d6*1)', '-(1d6)'],
    ['2+(-(1d6*1))', '2+(-(1d6))'],
    ['5-1*-2', '5--2'],
    ['2#1d6*1', '2#1d6'],
    ['[1+1]#1d6+0', '2#1d6'],
  ])('%s → %s', (input, expected) => {
    expect(omitNeutralTerms(input)).toBe(expected);
  });

  test.each([
    '1d20+1-1',
    '1d20+5',
    '1d6*0',
    '1d20+0*1d4',
    '2*3',
    '0',
    '1d20%1',
    '1d20+(1-1)',
    '1d20+0*max(1,2)',
    '1d20+0*{1}',
    '1d20+max(0,0)',
    '1d20+{0}',
  ])('keeps %s', (input) => {
    expect(omitNeutralTerms(input)).toBe(input);
  });

  test('memoizes results and stays bounded', () => {
    for (let index = 0; index < 300; index++) {
      expect(omitNeutralTerms(`1d${index + 2}+0`)).toBe(`1d${index + 2}`);
    }
    expect(omitNeutralTerms('1d299+0')).toBe('1d299');
    expect(omitNeutralTerms('1d299+0')).toBe('1d299');
  });

  test('leaves invalid formulas for the compiler to report', () => {
    expect(omitNeutralTerms('abc')).toBe('abc');
    expect(omitNeutralTerms('pool(0)')).toBe('pool(0)');
  });

  test('keeps comments in a form the normalizer reads back', () => {
    expect(omitNeutralTerms('1d20+0 [ataque]')).toBe('1d20 [ataque]');
    expect(omitNeutralTerms('1d20+0 /* a ] b */')).toBe('1d20 /* a ] b */');
    expect(omitNeutralTerms('1d20+0 // x ] */ y')).toBe('1d20 // x ] */ y');
    for (const input of ['1d20+0 [ataque]', '1d20+0 /* a ] b */', '1d20+0 // x ] */ y']) {
      expect(rollRpgDice(omitNeutralTerms(input), { seed: 'c' }).comment)
        .toBe(rollRpgDice(input, { seed: 'c' }).comment);
    }
  });

  test('never changes dice or totals, and the rewrite always parses', () => {
    const atoms = ['0', '1', '2', '0.0', '(0)', '(1)', '1d6', 'd8', '2d4', '-0', '-1', '3'];
    const operators = ['+', '-', '*', '/', '^'];
    let state = 7;
    const next = (bound: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return state % bound;
    };
    const expression = (depth: number): string => {
      if (depth === 0 || next(3) === 0) return atoms[next(atoms.length)] as string;
      const left = expression(depth - 1);
      const right = expression(depth - 1);
      const joined = `${left}${operators[next(operators.length)] as string}${right}`;
      return next(4) === 0 ? `(${joined})` : joined;
    };
    let rewritten = 0;
    for (let index = 0; index < 600; index++) {
      const input = `1d20+${expression(3)}`;
      let original: ReturnType<typeof rollRpgDice>;
      try {
        original = rollRpgDice(input, { seed: `p${index}` });
      } catch {
        continue;
      }
      const output = omitNeutralTerms(input);
      if (output !== input) rewritten++;
      expect(() => parseDiceNotation(output)).not.toThrow();
      const simplified = rollRpgDice(output, { seed: `p${index}` });
      expect(simplified.total).toBe(original.total);
      expect(simplified.dice.map((die) => die.value)).toEqual(original.dice.map((die) => die.value));
    }
    expect(rewritten).toBeGreaterThan(100);
  });

  test('mixed rolls apply it to generic formulas only when asked', () => {
    const options = { detail: 'compact', randomAlgorithm: 'xoshiro128ss', seed: 'm' } as const;
    const plain = rollMixedDice('2d6+pool(0)+0; v5(3,1,2)', options);
    const lean = rollMixedDice('2d6+pool(0)+0; v5(3,1,2)', { ...options, omitNeutralTerms: true });
    expect(plain.notation).toBe('2d6pool(+0)+0; v5(pool=3,hunger=1,difficulty=2)');
    expect(lean.notation).toBe('2d6; v5(pool=3,hunger=1,difficulty=2)');
    expect(lean.output.startsWith('2d6: ')).toBe(true);
    expect(lean.input).toBe('2d6+pool(0)+0; v5(3,1,2)');
    expect(lean.dice.map((die) => die.value)).toEqual(plain.dice.map((die) => die.value));
  });
});
