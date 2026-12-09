const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const BaseFont = require('../lib/font/BaseFont').default;
const { fixtures, layoutFixture, renderFixture } = require('./layout-fixtures.cjs');

// SHA-256 of PDF bytes generated from clean develop before measurement changes.
// The historical text encoder, writer, and layout arithmetic remain unchanged.
const hashes = {
  left: 'c8e26bdfff9a208a94776aa29d3c0eb434c42ce20ae0224b16db2aa8be855b51',
  center: 'a003bd6efd4257117859bdaef9a15efd2e55a2d4286af491988ce13adc7f6c4e',
  right: '2b9cdb8ed8924c320ebf674842de63989d5aa3cf888ce8ca4704fc012141c90a',
  whitespace: 'bbcafd697979990a754af3c24d6f984bd35caaa1e2eb0b89494284a8d00864b6',
  names: '069585c4bb5d5e515328559432b363253c91656fec27e5aec1d6eafbdb9f1b7c',
  longWord: '305e52a5fe3219d4fae545911f661349f6e0b0b2b8de62aaa1e461bb07515c05',
  handlingUnits: '6403caeab25cdfb0ad6751570277de100a57f209b4974ae00aac2cbe3d82ed97',
  pages: '7a9b2967c6c8d24661265a1ab6a3c4bbd7d38ca88a7ee8fa7f7bba285aad59ed'
};

function textNodes(node) {
  const result = node.type === 'text' ? [node] : [];
  (node.children || []).forEach(child => result.push(...textNodes(child)));
  return result;
}

describe('layout measurement performance', () => {
  Object.keys(fixtures).forEach(name => {
    it(`preserves exact PDF bytes for ${name}`, () => {
      assert.strictEqual(renderFixture(fixtures[name]), hashes[name]);
    });
  });

  it('shares unscaled BaseFont measurements across sibling blocks and font sizes', () => {
    let reads = 0;
    const widths = { fof: 1 };
    Object.defineProperty(widths, 65, { get: () => { reads++; return 2; } });
    const font = new BaseFont(widths, { fof: 1 });
    const before = Object.getOwnPropertyNames(font);
    layoutFixture({ align: 'center', sizes: [6, 8, 10.5], width: 100, lines: Array(6).fill('A') }, font);
    // Measure the word 'A' and complete line 'A ' only once each, not at every
    // size and again for alignment and stored line width.
    assert.strictEqual(reads, 2);
    assert.deepStrictEqual(Object.getOwnPropertyNames(font), before);
  });

  it('does not retain measurements on the font or context between documents', () => {
    let reads = 0;
    let glyphWidth = 2;
    const widths = { fof: 1 };
    Object.defineProperty(widths, 65, { get: () => { reads++; return glyphWidth; } });
    const font = new BaseFont(widths, { fof: 1 });
    const fixture = { align: 'right', sizes: [6], width: 100, lines: ['A', 'A'] };
    const first = textNodes(layoutFixture(fixture, font));
    assert.strictEqual(first[0].props.style.width, 18);
    glyphWidth = 3;
    const second = textNodes(layoutFixture(fixture, font));
    assert.strictEqual(second[0].props.style.width, 24);
    assert.strictEqual(reads, 4);
  });

  it('preserves distinct alignment and stored widths for nonlinear custom fonts', () => {
    const font = { width: (value, size = 1) => value.length * size + size * size };
    const nodes = textNodes(layoutFixture({ align: 'right', sizes: [2, 3], width: 50, lines: ['A', 'A'] }, font));
    assert.deepStrictEqual(nodes.map(node => [node.props.style.left, node.props.style.width]), [[42, 6], [35, 9]]);
  });
});
