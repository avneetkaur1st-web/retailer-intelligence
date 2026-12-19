// Unit tests for src/utils/money.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  MAX_MONEY_PAISE,
  MAX_QUANTITY_MILLI,
  MAX_UNIT_PRICE_PAISE,
  estimateLineTotalPaise,
  formatPaiseInr,
  formatQuantityMilli,
  parseDecimalToMinorUnits,
  parseMoneyToPaise,
  parseQuantityToMilli,
  parseUnitPriceToPaise,
  paiseToDecimalString,
  sumEstimatedPaise,
  sumPaise,
  type DecimalParseResult,
} from '../../src/utils/money.ts'

function ok(result: DecimalParseResult): bigint {
  if (!result.ok) {
    assert.fail(`expected ok, got ${result.reason}`)
  }
  return result.value
}

function reason(result: DecimalParseResult): string {
  assert.equal(result.ok, false, 'expected a parse failure')
  return result.ok ? '' : result.reason
}

/** Decimal text for integer minor units, built with integer arithmetic only. */
function minorToText(minor: bigint, scale: 2 | 3): string {
  const factor = scale === 2 ? 100n : 1000n
  return `${minor / factor}.${(minor % factor).toString().padStart(scale, '0')}`
}

/** Deterministic PRNG (mulberry32) so failures are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
}

function randomBigIntInclusive(next: () => number, max: bigint): bigint {
  const sixtyFourBits = (BigInt(next()) << 32n) | BigInt(next())
  return sixtyFourBits % (max + 1n)
}

/** Every value next to a power of ten, plus the range ends. */
function boundaryValues(max: bigint): bigint[] {
  const values = new Set<bigint>([0n, 1n, 2n, max - 1n, max])
  for (let power = 1n; power <= max; power *= 10n) {
    for (const delta of [-1n, 0n, 1n]) {
      const v = power + delta
      if (v >= 0n && v <= max) values.add(v)
    }
  }
  return [...values]
}

/**
 * Simulates the real path: the database sends decimal text, JSON.parse makes
 * a double (as supabase-js and mapProductRow do), and money.ts converts it.
 */
function roundTripThroughJsonNumber(minor: bigint, scale: 2 | 3): number {
  return JSON.parse(minorToText(minor, scale)) as number
}

describe('parseMoneyToPaise: fixed cases', () => {
  const cases: Array<[string | number, bigint]> = [
    [0, 0n],
    ['0', 0n],
    ['0.00', 0n],
    [0.01, 1n],
    [0.1, 10n],
    [0.29, 29n],
    [0.3, 30n],
    [19.99, 1999n],
    [25.5, 2550n],
    ['25.50', 2550n],
    [110, 11000n],
    [149.99, 14999n],
    [123456789.01, 12345678901n],
    [999999999.98, 99999999998n],
    [999999999.99, 99999999999n],
    [999999999999.99, 99999999999999n],
    ['999999999999.99', 99999999999999n],
  ]
  for (const [input, expected] of cases) {
    it(`${JSON.stringify(input)} -> ${expected}n`, () => {
      assert.equal(ok(parseMoneyToPaise(input)), expected)
    })
  }

  it('0.29 is exact even though 0.29 * 100 is not', () => {
    assert.notEqual(0.29 * 100, 29) // 28.999999999999996: why floats are never multiplied
    assert.equal(ok(parseMoneyToPaise(0.29)), 29n)
  })

  it('JSON-parsed server values convert exactly', () => {
    assert.equal(ok(parseMoneyToPaise(JSON.parse('199.94') as number)), 19994n)
    assert.equal(ok(parseMoneyToPaise(JSON.parse('110.00') as number)), 11000n)
  })
})

describe('parseMoneyToPaise: rejections', () => {
  const cases: Array<[string, string | number, string]> = [
    ['1.005 (three decimals)', 1.005, 'too_many_decimals'],
    ['"1.005"', '1.005', 'too_many_decimals'],
    ['"1.100" (extra zero decimal)', '1.100', 'too_many_decimals'],
    ['0.1 + 0.2 (computed value)', 0.1 + 0.2, 'too_many_decimals'],
    ['1.1 * 3 (computed value)', 1.1 * 3, 'too_many_decimals'],
    ['NaN', Number.NaN, 'not_a_number'],
    ['Infinity', Number.POSITIVE_INFINITY, 'not_finite'],
    ['-Infinity', Number.NEGATIVE_INFINITY, 'not_finite'],
    ['-0.01', -0.01, 'negative'],
    ['"-5"', '-5', 'negative'],
    ['1e21 (exponent from String)', 1e21, 'exponent'],
    ['1e-7 (exponent from String)', 1e-7, 'exponent'],
    ['"1e3"', '1e3', 'exponent'],
    ['"1E3"', '1E3', 'exponent'],
    ['""', '', 'empty'],
    ['"abc"', 'abc', 'invalid_format'],
    ['" 1"', ' 1', 'invalid_format'],
    ['"1 "', '1 ', 'invalid_format'],
    ['"+1"', '+1', 'invalid_format'],
    ['".5"', '.5', 'invalid_format'],
    ['"5."', '5.', 'invalid_format'],
    ['"1,000"', '1,000', 'invalid_format'],
    ['1000000000000 (over cap)', 1000000000000, 'out_of_range'],
    ['"1000000000000.00" (over cap)', '1000000000000.00', 'out_of_range'],
  ]
  for (const [label, input, expected] of cases) {
    it(label, () => {
      assert.equal(reason(parseMoneyToPaise(input)), expected)
    })
  }

  it('-0 is treated as zero, not negative', () => {
    assert.equal(ok(parseMoneyToPaise(-0)), 0n)
  })

  it('non-string, non-number input is rejected', () => {
    assert.equal(
      reason(parseDecimalToMinorUnits(null as unknown as string, 2, MAX_MONEY_PAISE)),
      'invalid_format',
    )
  })
})

describe('parseUnitPriceToPaise (product sellingPrice)', () => {
  it('accepts the product price cap 999999999.99', () => {
    assert.equal(ok(parseUnitPriceToPaise(999999999.99)), MAX_UNIT_PRICE_PAISE)
  })
  it('rejects one paisa above the product price cap', () => {
    assert.equal(reason(parseUnitPriceToPaise(1000000000)), 'out_of_range')
  })
  it('accepts a zero price', () => {
    assert.equal(ok(parseUnitPriceToPaise(0)), 0n)
  })
})

describe('parseQuantityToMilli', () => {
  const cases: Array<[string | number, bigint]> = [
    ['1', 1000n],
    ['2.5', 2500n],
    ['0.001', 1n],
    ['1.333', 1333n],
    [2.5, 2500n],
    ['999999999.999', MAX_QUANTITY_MILLI],
  ]
  for (const [input, expected] of cases) {
    it(`${JSON.stringify(input)} -> ${expected}n`, () => {
      assert.equal(ok(parseQuantityToMilli(input)), expected)
    })
  }
  it('rejects zero', () => {
    assert.equal(reason(parseQuantityToMilli('0')), 'zero_not_allowed')
    assert.equal(reason(parseQuantityToMilli('0.000')), 'zero_not_allowed')
  })
  it('rejects four decimals', () => {
    assert.equal(reason(parseQuantityToMilli('0.0001')), 'too_many_decimals')
  })
  it('rejects values over the cap', () => {
    assert.equal(reason(parseQuantityToMilli('1000000000')), 'out_of_range')
  })
  it('rejects negatives', () => {
    assert.equal(reason(parseQuantityToMilli('-1')), 'negative')
  })
})

describe('formatting', () => {
  it('formatQuantityMilli gives three decimals', () => {
    assert.equal(formatQuantityMilli(2500n), '2.500')
    assert.equal(formatQuantityMilli(1n), '0.001')
    assert.equal(formatQuantityMilli(1000n), '1.000')
    assert.equal(formatQuantityMilli(MAX_QUANTITY_MILLI), '999999999.999')
    assert.throws(() => formatQuantityMilli(-1n), RangeError)
  })

  it('paiseToDecimalString', () => {
    assert.equal(paiseToDecimalString(0n), '0.00')
    assert.equal(paiseToDecimalString(5n), '0.05')
    assert.equal(paiseToDecimalString(12345n), '123.45')
    assert.equal(paiseToDecimalString(-150n), '-1.50')
    assert.equal(paiseToDecimalString(MAX_MONEY_PAISE), '999999999999.99')
  })

  const inrCases: Array<[bigint, boolean, string]> = [
    [0n, false, '₹0'],
    [0n, true, '₹0.00'],
    [50n, false, '₹0.50'],
    [100n, false, '₹1'],
    [100n, true, '₹1.00'],
    [11000n, false, '₹110'],
    [19994n, false, '₹199.94'],
    [99900n, false, '₹999'],
    [100000n, false, '₹1,000'],
    [12345678901n, false, '₹12,34,56,789.01'],
    [10000000000n, false, '₹10,00,00,000'],
    [MAX_MONEY_PAISE, false, '₹9,99,99,99,99,999.99'],
    [-150n, false, '-₹1.50'],
    [-123456700n, true, '-₹12,34,567.00'],
  ]
  for (const [paise, fixed, expected] of inrCases) {
    it(`formatPaiseInr(${paise}n${fixed ? ', fixed' : ''}) -> ${expected}`, () => {
      assert.equal(formatPaiseInr(paise, { fixedDecimals: fixed }), expected)
    })
  }

  it('matches the existing formatInr style for whole and fractional amounts', () => {
    // formatInr(1234567.5) renders "₹12,34,567.50"; formatInr(1000) renders "₹1,000"
    assert.equal(formatPaiseInr(123456750n), '₹12,34,567.50')
    assert.equal(formatPaiseInr(100000n), '₹1,000')
  })
})

describe('estimates and sums', () => {
  it('rounds half away from zero like PostgreSQL round(numeric, 2)', () => {
    // 0.001 x 55.00 = 0.055 -> 0.06 (test A04)
    assert.equal(estimateLineTotalPaise(1n, 5500n), 6n)
    // 1.333 x 149.99 = 199.93667 -> 199.94 (test A03)
    assert.equal(estimateLineTotalPaise(1333n, 14999n), 19994n)
    // 0.75 x 149.99 = 112.4925 -> 112.49 (test E01)
    assert.equal(estimateLineTotalPaise(750n, 14999n), 11249n)
    // 2.5 x 55.00 = 137.50
    assert.equal(estimateLineTotalPaise(2500n, 5500n), 13750n)
  })

  it('handles the largest line without overflow (bigint)', () => {
    // 1000 x 999999999.99 = 999999999990.00 (test A09)
    assert.equal(estimateLineTotalPaise(1000000n, MAX_UNIT_PRICE_PAISE), 99999999999000n)
    // max quantity x max price exceeds the sale cap but is still exact
    assert.equal(
      estimateLineTotalPaise(MAX_QUANTITY_MILLI, MAX_UNIT_PRICE_PAISE),
      (MAX_QUANTITY_MILLI * MAX_UNIT_PRICE_PAISE + 500n) / 1000n,
    )
  })

  it('rejects negative inputs', () => {
    assert.throws(() => estimateLineTotalPaise(-1n, 100n), RangeError)
    assert.throws(() => estimateLineTotalPaise(1n, -100n), RangeError)
  })

  it('sums exactly beyond Number.MAX_SAFE_INTEGER', () => {
    const many = Array.from({ length: 200 }, () => MAX_MONEY_PAISE)
    const total = sumPaise(many)
    assert.equal(total, MAX_MONEY_PAISE * 200n)
    assert.ok(total > BigInt(Number.MAX_SAFE_INTEGER))
  })

  it('sums estimates', () => {
    const a = estimateLineTotalPaise(2500n, 5500n)
    const b = estimateLineTotalPaise(750n, 14999n)
    assert.equal(sumEstimatedPaise([a, b]), 24999n) // 249.99 (test E01)
  })
})

describe('decimal -> JSON number -> paise (extensive)', () => {
  const RANDOM_SAMPLES = 200_000

  function checkRange(label: string, max: bigint, scale: 2 | 3, seed: number) {
    const parse = (n: number) =>
      parseDecimalToMinorUnits(n, scale, max, { allowZero: true })

    it(`${label}: every boundary value round-trips`, () => {
      for (const minor of boundaryValues(max)) {
        assert.equal(ok(parse(roundTripThroughJsonNumber(minor, scale))), minor)
      }
    })

    it(`${label}: the lowest 100,000 values round-trip`, () => {
      for (let minor = 0n; minor < 100_000n; minor += 1n) {
        const result = parse(roundTripThroughJsonNumber(minor, scale))
        if (!result.ok || result.value !== minor) {
          assert.fail(`${minorToText(minor, scale)} failed`)
        }
      }
    })

    it(`${label}: the highest 100,000 values round-trip`, () => {
      for (let minor = max - 99_999n; minor <= max; minor += 1n) {
        const result = parse(roundTripThroughJsonNumber(minor, scale))
        if (!result.ok || result.value !== minor) {
          assert.fail(`${minorToText(minor, scale)} failed`)
        }
      }
    })

    it(`${label}: ${RANDOM_SAMPLES.toLocaleString('en-US')} random values round-trip`, () => {
      const next = mulberry32(seed)
      for (let i = 0; i < RANDOM_SAMPLES; i += 1) {
        const minor = randomBigIntInclusive(next, max)
        const result = parse(roundTripThroughJsonNumber(minor, scale))
        if (!result.ok || result.value !== minor) {
          assert.fail(`seed ${seed}, sample ${i}: ${minorToText(minor, scale)} failed`)
        }
      }
    })
  }

  checkRange('product price (<= 999999999.99)', MAX_UNIT_PRICE_PAISE, 2, 0x5a1e5)
  checkRange('sale total (<= 999999999999.99)', MAX_MONEY_PAISE, 2, 0x70a1)
  checkRange('stock / quantity (<= 999999999.999)', MAX_QUANTITY_MILLI, 3, 0x9a1e)
})
