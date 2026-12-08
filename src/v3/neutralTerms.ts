import { parseNormalizedDiceInput } from './normalization.js';
import type { ExpressionNode } from './syntax/ast.js';
import { parseDiceNotation } from './syntax/parser.js';

/**
 * Removes terms that cannot change a result, so what is shown (notation,
 * output, group labels) carries only what matters: `+0`, `-0`, `0+`, `+(0)`,
 * `+0*5`, `*1`, `1*`, `/1`, `^1` and neutral pool adjustments (`pool(0)`).
 *
 * Only dice-free constants are removed: a term with dice always stays, even
 * when it is multiplied by zero, and every die is still rolled exactly as
 * before. Separate non-zero terms are never folded (`+1-1` stays), because
 * each one usually stands for a different modifier.
 *
 * Works on one generic formula (with an optional `N#` prefix and comments).
 * When nothing is neutral, or the input is not a valid formula, it is
 * returned unchanged. Results are memoized: a sheet rolls the same few
 * formulas over and over.
 */
export function omitNeutralTerms(input: string): string {
  const cached = memo.get(input);
  if (cached !== undefined) return cached;
  if (memo.size >= MEMO_LIMIT) memo.clear();
  const output = rewrite(input);
  memo.set(input, output);
  return output;
}

const MEMO_LIMIT = 256;
const memo = new Map<string, string>();

function rewrite(input: string): string {
  const normalized = parseNormalizedDiceInput(input);
  const withoutPool = normalized.notation.replace(/pool\([+-]?0\)/gu, '');
  let ast: ExpressionNode;
  try {
    ast = parseDiceNotation(withoutPool);
  } catch {
    // Not a valid formula: compiling the original reports the real error.
    return input;
  }
  const ranges: Array<readonly [number, number]> = [];
  collectNeutralRanges(ast, ranges);
  if (ranges.length === 0 && withoutPool === normalized.notation) return input;

  // Ranges never overlap (a removed side is not visited) and each leaves one
  // whole operand in place of its binary node, which binds at least as
  // tightly: the rewrite always parses (see the property test).
  ranges.sort((left, right) => left[0] - right[0]);
  let notation = '';
  let cursor = 0;
  for (const [start, end] of ranges) {
    notation += withoutPool.slice(cursor, start);
    cursor = end;
  }
  notation += withoutPool.slice(cursor);

  const prefix = normalized.isMultiRoll
    ? normalized.normalizedNotation.slice(0, normalized.normalizedNotation.length - normalized.notation.length)
    : '';
  return `${prefix}${notation}${formatComment(normalized.comment)}`;
}

function formatComment(comment: string): string {
  if (comment.length === 0) return '';
  if (!comment.includes(']')) return ` [${comment}]`;
  if (!comment.includes('*/')) return ` /* ${comment} */`;
  // A line comment ends at the first line break: keep it on one line.
  return ` // ${comment.replace(/\s+/gu, ' ')}`;
}

/** Numbers combined only by + - * and parentheses: no dice, no division by zero to hide. */
function isConstant(node: ExpressionNode): boolean {
  switch (node.kind) {
    case 'number':
      return !node.implicit;
    case 'parenthesized':
      return isConstant(node.expression);
    case 'unary':
      return isConstant(node.operand);
    case 'binary':
      return (node.operator === '+' || node.operator === '-' || node.operator === '*')
        && isConstant(node.left) && isConstant(node.right);
    case 'function':
    case 'dice':
    case 'group':
      return false;
  }
}

function isZero(node: ExpressionNode): boolean {
  switch (node.kind) {
    case 'number':
      return !node.implicit && node.value === 0;
    case 'parenthesized':
      return isZero(node.expression);
    case 'unary':
      return isZero(node.operand);
    case 'binary':
      return node.operator === '*' && isConstant(node)
        && (isZero(node.left) || isZero(node.right));
    case 'function':
    case 'dice':
    case 'group':
      return false;
  }
}

function isOne(node: ExpressionNode): boolean {
  if (node.kind === 'parenthesized') return isOne(node.expression);
  return node.kind === 'number' && !node.implicit && node.value === 1;
}

function collectNeutralRanges(node: ExpressionNode, ranges: Array<readonly [number, number]>): void {
  switch (node.kind) {
    case 'binary': {
      const { left, operator, right } = node;
      // Drop the operator with its neutral right side…
      const neutralRight = ((operator === '+' || operator === '-') && isZero(right))
        || ((operator === '*' || operator === '/' || operator === '^' || operator === '**') && isOne(right));
      if (neutralRight) {
        ranges.push([left.span.end, right.span.end]);
        collectNeutralRanges(left, ranges);
        return;
      }
      // …or a neutral left side with the operator.
      const neutralLeft = (operator === '+' && isZero(left)) || (operator === '*' && isOne(left));
      if (neutralLeft) {
        ranges.push([left.span.start, right.span.start]);
        collectNeutralRanges(right, ranges);
        return;
      }
      collectNeutralRanges(left, ranges);
      collectNeutralRanges(right, ranges);
      return;
    }
    case 'parenthesized':
      collectNeutralRanges(node.expression, ranges);
      return;
    case 'unary':
      collectNeutralRanges(node.operand, ranges);
      return;
    case 'function':
      for (const argument of node.arguments) collectNeutralRanges(argument, ranges);
      return;
    case 'group':
      for (const expression of node.expressions) collectNeutralRanges(expression, ranges);
      return;
    case 'number':
    case 'dice':
      return;
  }
}
