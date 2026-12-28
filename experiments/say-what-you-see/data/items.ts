// What every participant sees: five photos to name, then five names to read.

export const LANGS = ['en', 'de', 'nl'] as const;
export type Lang = (typeof LANGS)[number];

export interface PhotoItem {
	id: string;
	kind: 'photo';
	/** Species, as confirmed on iNaturalist. */
	taxon: string;
	common: Record<Lang, string>;
	/** iNaturalist observation the photo comes from. */
	source: string;
	credit: string;
}

export interface NameItem {
	id: string;
	kind: 'name';
	taxon: string;
	latin: boolean;
	/** What the person reads. */
	text: Record<Lang, string>;
}

export type Item = PhotoItem | NameItem;

// Image files are named by number, so the address doesn't give the answer away.
import photoSources from './photos.json';

const photo = (id: string, taxon: string, common: Record<Lang, string>): PhotoItem => ({
	id,
	kind: 'photo',
	taxon,
	common,
	...photoSources[id as keyof typeof photoSources]
});

const same = (name: string): Record<Lang, string> => ({ en: name, de: name, nl: name });

// Chosen for how well each vocabulary covers them, so we can see whether a
// vocabulary helps the names in it and whether it harms the others:
//
//                          app's hint   Berlin hint   Berlin list of 200
//   Vespa crabro (common)      no           yes             yes
//   Gryllotalpa (common)       no           no              no
//   Orthetrum cancellatum      no           yes             yes
//   Osmia cornuta              yes          no              yes
//   Lucanus cervus             no           no              no
//
// worker/items.test.ts checks this table against the lists.
export const ITEMS: Item[] = [
	photo('p1', 'Coccinella septempunctata', { en: 'Seven-spot ladybird', de: 'Siebenpunkt-Marienkäfer', nl: 'Zevenstippelig lieveheersbeestje' }),
	photo('p2', 'Episyrphus balteatus', { en: 'Marmalade hoverfly', de: 'Hainschwebfliege', nl: 'Snorzweefvlieg' }),
	photo('p3', 'Aglais io', { en: 'Peacock butterfly', de: 'Tagpfauenauge', nl: 'Dagpauwoog' }),
	photo('p4', 'Pyrrhocoris apterus', { en: 'Firebug', de: 'Gemeine Feuerwanze', nl: 'Vuurwants' }),
	photo('p5', 'Bombus lapidarius', { en: 'Red-tailed bumblebee', de: 'Steinhummel', nl: 'Steenhommel' }),
	{ id: 'n1', kind: 'name', latin: false, taxon: 'Vespa crabro', text: { en: 'European hornet', de: 'Hornisse', nl: 'Europese hoornaar' } },
	{ id: 'n2', kind: 'name', latin: false, taxon: 'Gryllotalpa gryllotalpa', text: { en: 'European mole cricket', de: 'Maulwurfsgrille', nl: 'Veenmol' } },
	{ id: 'n3', kind: 'name', latin: true, taxon: 'Orthetrum cancellatum', text: same('Orthetrum cancellatum') },
	{ id: 'n4', kind: 'name', latin: true, taxon: 'Osmia cornuta', text: same('Osmia cornuta') },
	{ id: 'n5', kind: 'name', latin: true, taxon: 'Lucanus cervus', text: same('Lucanus cervus') }
];

export const itemById = new Map(ITEMS.map((i) => [i.id, i]));
