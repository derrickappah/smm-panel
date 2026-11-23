import {
  formatCompactQtyNumber,
  formatQuantityCompact,
  formatQuantityRangeFull,
  formatOrderQuantityDisplay,
  hasVariableQuantityRange,
  normalizePackageQuantityFields,
  stripQuantityMaxOrThrow,
} from './packageQuantityRange';

describe('packageQuantityRange helpers', () => {
  test('formats single and variable ranges cleanly in compact and full forms', () => {
    expect(formatCompactQtyNumber(1000)).toBe('1K');
    expect(formatCompactQtyNumber(1500)).toBe('1.5K');
    expect(formatCompactQtyNumber(4000)).toBe('4K');

    const variablePkg = { quantity: 1000, quantity_max: 4000 };
    expect(hasVariableQuantityRange(variablePkg)).toBe(true);
    expect(formatQuantityCompact(variablePkg)).toBe('1K - 4K');
    expect(formatQuantityRangeFull(variablePkg, undefined, { estimatedLabel: true })).toBe(
      '1,000 - 4,000 (Estimated Range)'
    );

    const fixedPkg = { quantity: 1000, quantity_max: null };
    expect(hasVariableQuantityRange(fixedPkg)).toBe(false);
    expect(formatQuantityCompact(fixedPkg)).toBe('1K');
    expect(formatQuantityRangeFull(fixedPkg, undefined, { fixedLabel: true })).toBe(
      '1,000 (Fixed)'
    );
  });

  test('formatOrderQuantityDisplay falls back from order.quantity_max to package.quantity_max', () => {
    expect(
      formatOrderQuantityDisplay(
        { quantity: 1000, quantity_max: 4000 },
        { includePlus: true }
      )
    ).toBe('+1,000 - 4,000');

    expect(
      formatOrderQuantityDisplay({
        quantity: 1000,
        promotion_packages: { quantity_max: 4000 },
      })
    ).toBe('1,000 - 4,000');

    expect(formatOrderQuantityDisplay({ quantity: 1000 })).toBe('1,000');
  });

  test('normalizePackageQuantityFields validates min < max when variable range is enabled', () => {
    expect(
      normalizePackageQuantityFields({ quantity: '1000', has_variable_quantity: false })
    ).toEqual({ quantity: 1000, quantity_max: null });

    expect(
      normalizePackageQuantityFields({
        quantity: '1000',
        quantity_max: '4000',
        has_variable_quantity: true,
      })
    ).toEqual({ quantity: 1000, quantity_max: 4000 });

    expect(() =>
      normalizePackageQuantityFields({
        quantity: '1000',
        quantity_max: '1000',
        has_variable_quantity: true,
      })
    ).toThrow(/greater than Min quantity/i);
  });

  test('stripQuantityMaxOrThrow strips null quantity_max pre-migration and throws when variable range is set', () => {
    expect(
      stripQuantityMaxOrThrow(
        { name: 'Pkg', quantity: 1000, quantity_max: null },
        { code: 'PGRST204', message: "Could not find the 'quantity_max' column" }
      )
    ).toEqual({ name: 'Pkg', quantity: 1000 });

    expect(() =>
      stripQuantityMaxOrThrow(
        { name: 'Pkg', quantity: 1000, quantity_max: 4000 },
        { code: 'PGRST204', message: "Could not find the 'quantity_max' column" }
      )
    ).toThrow(/20261123_variable_promo_package_quantity\.sql/);
  });
});
