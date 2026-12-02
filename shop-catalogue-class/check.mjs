import { assert, load } from './runtime.mjs';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const web = await load('web/index.ts');
const m = await load('server/index.ts');
for (const name of ['createCatalogueQuery', 'minutesOf', 'validateCatalogue', 'slugify', 'settingsFrom', 'installedSettings', 'DEFAULT_SETTINGS']) {
  assert.equal(typeof web[name], typeof m[name], `web and server both export ${name}`);
}

// A stand-in for money's parseMoney: a number beside the currency's sign, with two optional decimals after "," or ".".
const calls = [];
const SIGNS = { EUR: '€', GBP: '£' };
const parsePrice = (text, currency) => {
  calls.push(currency);
  const sign = SIGNS[currency];
  const match = new RegExp(`(\\d+)(?:[.,](\\d{2}))?\\s*${sign}|${sign}\\s*(\\d+)(?:[.,](\\d{2}))?`).exec(text);
  return match ? Number(match[1] ?? match[3]) * 100 + Number(match[2] ?? match[4] ?? 0) : null;
};

// Settings.
assert.deepEqual(m.DEFAULT_SETTINGS, { fileLanguage: 'en' });
assert.deepEqual(m.settingsFrom({ fileLanguage: '{{fileLanguage}}' }), { fileLanguage: 'en' });
assert.deepEqual(m.settingsFrom({ fileLanguage: 'es' }), { fileLanguage: 'es' });
assert.throws(() => m.settingsFrom({ fileLanguage: 'English' }), RangeError);
assert.deepEqual(m.settingsFrom(m.installedSettings()), m.installedSettings());

// Labels, slugs.
const lengths = { '45 minutes': 45, '60 minutos (Medio)': 60, '30 minutes - 1 area': 30, 'Small area': null, '1 h 30': 90, '1,5 horas': 90, "90'": 90, '45': 45,
  '2 areas - 45 minutes': 45, 'Pack of 5 sessions': null };
for (const [label, minutes] of Object.entries(lengths)) assert.equal(m.minutesOf(label), minutes, label);
assert.equal(m.slugify('Hands & Feet Care'), 'hands-feet-care');
assert.equal(m.slugify('Categoría de ejemplo Ñandú'), 'categoria-de-ejemplo-nandu');

// One item file in English and one in Spanish: the sections are the file's own, in its order, and the price section is the one
// holding a table, whatever its heading.
const english = `# Example service 1

A slow, *careful* lorem ipsum dolor sit amet.

## What's included

Lorem ipsum dolor sit amet.

- One **bold** item
- A second item

## Prices

| Length | Price |
|---|---|
| 45 minutes | 60 € |
| 60 minutes | €75.50 |
| **Packs** | |

## Good to know

Consectetur adipiscing elit.

Sed do eiusmod tempor.
`;
const spanish = `# Servicio de ejemplo 1

Un lorem ipsum lento.

## Qué incluye

- Un elemento

## Tarifas

| Opción | Precio | Duración |
|:--|:-:|--:|
| Corta | 60 € | 45 minutos |
| Larga | 75,50 € | 60 minutos |

## Conviene saber

Adipiscing elit.
`;
const parsedEnglish = m.parseItemMarkdown(english, parsePrice, 'EUR');
assert.equal(parsedEnglish.title, 'Example service 1');
assert.equal(parsedEnglish.summary, 'A slow, careful lorem ipsum dolor sit amet.');
assert.deepEqual(parsedEnglish.options, [{ label: '45 minutes', minutes: 45, price: 6000, priceText: '60 €' },
  { label: '60 minutes', minutes: 60, price: 7550, priceText: '€75.50' }]);
assert.deepEqual(parsedEnglish.sections, [
  { heading: "What's included", paragraphs: ['Lorem ipsum dolor sit amet.'], bullets: ['One bold item', 'A second item'] },
  { heading: 'Good to know', paragraphs: ['Consectetur adipiscing elit.', 'Sed do eiusmod tempor.'], bullets: [] }]);
assert.equal(parsedEnglish.warnings.length, 1);
const parsedSpanish = m.parseItemMarkdown(spanish, parsePrice, 'EUR');
assert.equal(parsedSpanish.title, 'Servicio de ejemplo 1');
assert.deepEqual(parsedSpanish.options.map((option) => [option.label, option.minutes, option.price, option.priceText]),
  [['Corta - 45 minutos', 45, 6000, '60 €'], ['Larga - 60 minutos', 60, 7550, '75,50 €']]);
assert.deepEqual(parsedSpanish.sections.map((section) => section.heading), ['Qué incluye', 'Conviene saber']);
assert.deepEqual(parsedSpanish.warnings, []);
assert.ok(calls.length > 0 && calls.every((currency) => currency === 'EUR'));
for (const [prices, first, second] of [['Prix', 'Ce qui est inclus', 'Bon à savoir'], ['Preise', 'Was enthalten ist', 'Gut zu wissen'],
  ['Prijzen', 'Inbegrepen', 'Goed om te weten']]) {
  const parsed = m.parseItemMarkdown(`# T\n\n## ${first}\n\n- a\n\n## ${prices}\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n\n## ${second}\n\nE.\n`, parsePrice, 'EUR');
  assert.deepEqual([parsed.options.length, parsed.sections], [1, [{ heading: first, paragraphs: [], bullets: ['a'] },
    { heading: second, paragraphs: ['E.'], bullets: [] }]], prices);
}
assert.deepEqual(m.parseItemMarkdown('# T\n\n## Prices\n\n| a | b |\n|---|---|\n| 30 min | £35 |\n| 45 min | 40 € |\n', parsePrice, 'GBP').options.map((o) => o.price), [3500]);
assert.deepEqual(m.parseItemMarkdown('# T\n\nNo table.\n\n## Notes\n\nN.\n', parsePrice, 'EUR').warnings, ['no price table']);

// A content folder with two categories: one in the flat layout, one with a folder per item and translated file names.
const root = mkdtempSync(join(tmpdir(), 'shop-catalogue-class-'));
const put = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
try {
  put('content/categories.json', JSON.stringify({ _note: 'not a category', 'Example category 1': { es: 'Categoría de ejemplo 1' },
    'Example category 2': { en: 'Second examples', es: 'Ejemplos segundos' } }));
  put('content/Example category 1/Example service 1.md', english);
  put('content/Example category 1/Example service 1.es.md', spanish);
  put('content/Example category 2/Example service 2/Example service 2.md', '# Example service 2\n\nLorem.\n\n## Prices\n\n| Length | Price |\n|---|---|\n| 60 minutes | 95 € |\n');
  put('content/Example category 2/Example service 2/Servicio de ejemplo 2.es.md', '# Servicio de ejemplo 2\n\nLorem.\n\n## Precios\n\n| Duración | Precio |\n|---|---|\n| 60 minutos | 95 € |\n');
  put('content/_drafts/Draft.md', english);
  put('public/icons/example-service-1.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  put('public/categories/example-category-1.png', 'image');
  calls.length = 0;
  const assets = { iconDir: join(root, 'public/icons'), iconUrl: '/icons', categoryImageDir: join(root, 'public/categories'), categoryImageUrl: '/categories' };
  const { catalogues, warnings, errors } = await m.buildCatalogues({ root: join(root, 'content'), languages: ['en', 'es'], fileLanguage: 'en', currency: 'EUR', parsePrice, assets });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((warning) => warning.includes('no icon example-service-2')));
  assert.ok(calls.every((currency) => currency === 'EUR'));
  assert.deepEqual(Object.keys(catalogues), ['en', 'es']);
  for (const language of ['en', 'es']) {
    assert.deepEqual(m.validateCatalogue(catalogues[language]), []);
    assert.equal(catalogues[language].language, language);
    assert.equal(catalogues[language].currency, 'EUR');
  }
  const shape = (catalogue) => catalogue.categories.map((category) => [category.slug, category.name, category.image, category.items.map((item) => [item.slug, item.title, item.icon])]);
  assert.deepEqual(shape(catalogues.en), [['example-category-1', 'Example category 1', '/categories/example-category-1.png', [['example-service-1', 'Example service 1', '/icons/example-service-1.svg']]],
    ['example-category-2', 'Second examples', null, [['example-service-2', 'Example service 2', null]]]]);
  assert.deepEqual(shape(catalogues.es), [['example-category-1', 'Categoría de ejemplo 1', '/categories/example-category-1.png', [['example-service-1', 'Servicio de ejemplo 1', '/icons/example-service-1.svg']]],
    ['example-category-2', 'Ejemplos segundos', null, [['example-service-2', 'Servicio de ejemplo 2', null]]]]);
  assert.deepEqual(catalogues.es.categories[0].items[0].sections.map((section) => section.heading), ['Qué incluye', 'Conviene saber']);

  // The queries the pages ask, a language without a catalogue, search.
  const query = m.createCatalogueQuery(catalogues, { fallbackLanguage: 'en' });
  assert.deepEqual(query.languages(), ['en', 'es']);
  assert.deepEqual(query.categories('es'), [{ slug: 'example-category-1', name: 'Categoría de ejemplo 1', image: '/categories/example-category-1.png', itemCount: 1, minPrice: 6000 },
    { slug: 'example-category-2', name: 'Ejemplos segundos', image: null, itemCount: 1, minPrice: 9500 }]);
  assert.equal(query.category('example-category-1', 'en').items.length, 1);
  assert.equal(query.category('none', 'en'), null);
  assert.equal(query.item('example-service-1', 'es').title, 'Servicio de ejemplo 1');
  assert.equal(query.item('example-service-1', 'fr').title, 'Example service 1');
  assert.equal(query.item('example-service-1', 'es-MX').title, 'Servicio de ejemplo 1');
  assert.equal(query.item('missing', 'en'), null);
  assert.deepEqual(query.items('en').map((item) => item.slug), ['example-service-1', 'example-service-2']);
  assert.deepEqual(query.option('example-service-1', 60, 'es'), { label: 'Larga - 60 minutos', minutes: 60, price: 7550, priceText: '75,50 €' });
  assert.equal(query.option('example-service-1', 30, 'es'), null);
  assert.deepEqual(query.index(), [{ slug: 'example-service-1', categorySlug: 'example-category-1' }, { slug: 'example-service-2', categorySlug: 'example-category-2' }]);
  assert.deepEqual(query.search('EJEMPLO 1', 'es'), [{ kind: 'category', slug: 'example-category-1', categorySlug: 'example-category-1', name: 'Categoría de ejemplo 1' },
    { kind: 'item', slug: 'example-service-1', categorySlug: 'example-category-1', name: 'Servicio de ejemplo 1' }]);
  assert.deepEqual(query.search('servicio 2', 'es').map((result) => result.slug), ['example-service-2']);
  assert.deepEqual(query.search('ejemplo', 'es', 1).map((result) => result.kind), ['category']);
  assert.deepEqual(query.search('  ', 'es'), []);
  assert.throws(() => m.createCatalogueQuery({}), RangeError);
  assert.throws(() => m.createCatalogueQuery(catalogues, { fallbackLanguage: 'de' }), RangeError);
  assert.throws(() => m.createCatalogueQuery({ en: catalogues.es }), RangeError);
  assert.ok(m.validateCatalogue({ ...catalogues.en, format: 1 }).length > 0);
  assert.ok(m.validateCatalogue({ format: 2, language: 'en', currency: 'EUR', categories: [{ slug: 'x', name: 'X', image: null, items: 'none' }] }).length > 0);

  // Writing the catalogues for the pages.
  const written = await m.writeCatalogues(join(root, 'generated'), catalogues);
  assert.deepEqual(written.map((path) => path.split(/[\\/]/).at(-1)), ['catalogue-en.json', 'catalogue-es.json']);
  assert.deepEqual(JSON.parse(readFileSync(written[0], 'utf8')), catalogues.en);
  await assert.rejects(m.writeCatalogues(join(root, 'generated'), { en: { ...catalogues.en, format: 1 } }), RangeError);

  // File languages: a suffix names its language whatever fileLanguage is; a file without one is in fileLanguage; two are an error.
  put('second/Things/Item.md', '# Elemento\n\n## Precios\n\n| a | b |\n|---|---|\n| 30 minutos | 55 € |\n');
  put('second/Things/Item.en.md', '# Item\n\n## Prices\n\n| a | b |\n|---|---|\n| 30 minutes | 55 € |\n');
  const second = await m.buildCatalogues({ root: join(root, 'second'), languages: ['en', 'es'], fileLanguage: 'es', currency: 'EUR', parsePrice });
  assert.deepEqual(second.errors, []);
  assert.deepEqual([second.catalogues.en.categories[0].items[0].title, second.catalogues.es.categories[0].items[0].title], ['Item', 'Elemento']);
  put('third/Things/Item.md', '# Item\n');
  put('third/Things/Item.en.md', '# Item\n');
  put('third/Things/Item.es.md', '# Elemento\n');
  const third = await m.buildCatalogues({ root: join(root, 'third'), languages: ['en', 'es'], fileLanguage: 'en', currency: 'EUR', parsePrice });
  assert.equal(third.errors.length, 1);
  assert.ok(third.errors[0].includes('Item.md') && third.errors[0].includes('Item.en.md'));
  assert.deepEqual(third.catalogues.en.categories, []);
  // A language without its own file shows the fileLanguage text; an item without a fileLanguage file is left out.
  const wider = await m.buildCatalogues({ root: join(root, 'content'), languages: ['en', 'es', 'fr'], fileLanguage: 'en', currency: 'EUR', parsePrice });
  assert.deepEqual(wider.errors, []);
  assert.equal(wider.catalogues.fr.categories.find((category) => category.slug === 'example-category-1').items[0].title, 'Example service 1');
  assert.equal(wider.catalogues.es.categories.find((category) => category.slug === 'example-category-1').items[0].title, 'Servicio de ejemplo 1');
  assert.ok(wider.warnings.some((warning) => warning.includes('Example service 1') && warning.includes('fr')));
  put('fourth/Things/Elemento.es.md', '# Elemento\n');
  assert.deepEqual((await m.buildCatalogues({ root: join(root, 'fourth'), languages: ['en', 'es'], currency: 'EUR', parsePrice })).catalogues.es.categories, []);
  await assert.rejects(m.buildCatalogues({ root: join(root, 'content'), languages: ['en', 'es'], fileLanguage: 'fr', currency: 'EUR', parsePrice }), RangeError);
  await assert.rejects(m.buildCatalogues({ root: join(root, 'content'), languages: ['en', 'es'], currency: 'EUR', parsePrice, assets: { iconDir: 'x' } }), RangeError);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log('shop catalogue class: all checks passed');
