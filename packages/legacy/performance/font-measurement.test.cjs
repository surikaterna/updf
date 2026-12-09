const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const BaseFont = require('../lib/font/BaseFont').default;
const helvetica = require('../lib/font/helvetica').default;
const createTextMeasurer = require('../lib/font/createTextMeasurer').default;

describe('document-scoped text measurements', () => {
  it('reuses BaseFont unit widths across sizes without losing kerning or rounding', () => {
    let reads = 0;
    const widths = { 0: 53, 86: 66, fof: 100 };
    Object.defineProperty(widths, 65, { get: () => { reads++; return 66; } });
    const font = new BaseFont(widths, { 65: { 86: 8 }, fof: -100 });
    const measure = createTextMeasurer();
    const expected = font.width('AV', 1);
    reads = 0;
    [6, 8, 10.5, 0, -0, 0.1, 1 / 3].forEach(size => {
      assert.ok(Object.is(measure(font, 'AV', size), expected * size));
    });
    assert.strictEqual(measure(font, 'AV'), expected);
    assert.strictEqual(reads, 1);
  });

  it('preserves actual Helvetica measurements for whitespace, names and unusual sizes', () => {
    const measure = createTextMeasurer();
    ['', ' ', '  A  ', 'AVATAR To WA', 'Müller Ångström', 'Żółć Červený', 'a\nb', '😀'].forEach(value => {
      [undefined, null, 0, -0, 1, 6, 10.5, -2, Infinity, NaN].forEach(size => {
        assert.ok(Object.is(measure(helvetica, value, size), helvetica.width(value, size)));
      });
      assert.ok(Object.is(measure(helvetica, value), helvetica.width(value)));
    });
  });

  it('separates fonts and preserves nonlinear overrides and this binding', () => {
    const measure = createTextMeasurer();
    const customWidth = function (value, size = 1) { return this.factor * value.length * size + size * size; };
    const first = { factor: 2, width: customWidth };
    const second = { factor: 3, width: customWidth };
    [first, second].forEach(font => {
      [1, 2, 3].forEach(size => assert.strictEqual(measure(font, 'AV', size), font.width('AV', size)));
    });
    const overridden = Object.create(helvetica);
    overridden.factor = 4;
    overridden.width = customWidth;
    assert.strictEqual(measure(overridden, 'AV', 2), 20);
    assert.strictEqual(measure(overridden, 'AV'), 9);
  });

  it('preserves omitted versus undefined sizes and signed zero for custom fonts', () => {
    const measure = createTextMeasurer();
    const font = { width(value, size) {
      // Exercise the legacy optional-argument distinction intentionally.
      if (arguments.length === 1) return 10;
      if (size === undefined) return 20;
      return Object.is(size, -0) ? 30 : 40;
    } };
    for (let i = 0; i < 2; i++) {
      assert.strictEqual(measure(font, 'A'), 10);
      assert.strictEqual(measure(font, 'A', undefined), 20);
      assert.strictEqual(measure(font, 'A', -0), 30);
      assert.strictEqual(measure(font, 'A', 0), 40);
    }
  });

  it('bounds total cache entries across fonts while keeping existing entries reusable', () => {
    let reads = 0;
    const width = (value, size = 1) => { reads++; return value.length * size; };
    const first = { width };
    const second = { width };
    const measure = createTextMeasurer(2);
    measure(first, 'A', 1);
    measure(first, 'B', 1);
    measure(first, 'C', 1);
    measure(first, 'C', 1);
    measure(first, 'A', 1);
    assert.strictEqual(reads, 4);
    measure(second, 'A', 1);
    measure(second, 'A', 1);
    assert.strictEqual(reads, 6);
  });

  it('bypasses long strings and permits caching to be disabled', () => {
    let reads = 0;
    const font = { width: value => { reads++; return value.length; } };
    const measure = createTextMeasurer();
    measure(font, 'x'.repeat(513));
    measure(font, 'x'.repeat(513));
    measure(font, 'short');
    measure(font, 'short');
    assert.strictEqual(reads, 3);
    const uncached = createTextMeasurer(0);
    uncached(font, 'short');
    uncached(font, 'short');
    assert.strictEqual(reads, 5);
  });

  it('caches zero and NaN results and does not cache thrown errors', () => {
    let reads = 0;
    const font = { width: value => {
      reads++;
      if (value === 'error') throw new Error('font failed');
      return value ? NaN : 0;
    } };
    const measure = createTextMeasurer();
    for (let i = 0; i < 2; i++) {
      assert.strictEqual(measure(font, ''), 0);
      assert.ok(Number.isNaN(measure(font, 'NaN')));
      assert.throws(() => measure(font, 'error'), /font failed/);
    }
    assert.strictEqual(reads, 4);
  });

  it('invalidates cached values when a custom width function is replaced', () => {
    const font = { width: () => 1 };
    const measure = createTextMeasurer();
    assert.strictEqual(measure(font, 'A'), 1);
    font.width = () => 2;
    assert.strictEqual(measure(font, 'A'), 2);
  });
});
