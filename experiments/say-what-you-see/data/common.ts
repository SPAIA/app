// Everyday names for the scientific names on the result page. Display only:
// nothing here reaches speech recognition, name matching or scoring.

import type { Taxon } from '../../../src/lib/voice/resolve';
import berlin from './berlin.json';
import { ITEMS, LANGS, type Lang } from './items';

/** [English, German, Dutch] */
const NAMES: Record<string, [string, string, string]> = {
	// Classes and other animals people might name
	Insecta: ['insects', 'Insekten', 'insecten'],
	Arachnida: ['arachnids', 'Spinnentiere', 'spinachtigen'],
	Araneae: ['spiders', 'Webspinnen', 'spinnen'],
	Opiliones: ['harvestmen', 'Weberknechte', 'hooiwagens'],
	Gastropoda: ['snails and slugs', 'Schnecken', 'slakken'],
	Isopoda: ['woodlice and relatives', 'Asseln', 'pissebedden'],
	Diplopoda: ['millipedes', 'Doppelfüßer', 'miljoenpoten'],
	Chilopoda: ['centipedes', 'Hundertfüßer', 'duizendpoten'],
	// Bees, wasps and ants
	Hymenoptera: ['bees, wasps and ants', 'Bienen, Wespen und Ameisen', 'bijen, wespen en mieren'],
	Apoidea: ['bees and related wasps', 'Bienen und verwandte Wespen', 'bijen en verwante wespen'],
	Apidae: ['honeybees, bumblebees and relatives', 'Honigbienen, Hummeln und Verwandte', 'honingbijen, hommels en verwanten'],
	Apis: ['honeybees', 'Honigbienen', 'honingbijen'],
	Bombus: ['bumblebees', 'Hummeln', 'hommels'],
	Xylocopa: ['carpenter bees', 'Holzbienen', 'houtbijen'],
	Megachilidae: ['mason and leafcutter bees', 'Mauer- und Blattschneiderbienen', 'metsel- en behangersbijen'],
	Osmia: ['mason bees', 'Mauerbienen', 'metselbijen'],
	Megachile: ['leafcutter bees', 'Blattschneiderbienen', 'behangersbijen'],
	Andrena: ['mining bees', 'Sandbienen', 'zandbijen'],
	Andrenidae: ['mining bees', 'Sandbienen und Verwandte', 'zandbijen en verwanten'],
	Halictidae: ['sweat bees', 'Furchenbienen und Verwandte', 'groefbijen en verwanten'],
	Formicidae: ['ants', 'Ameisen', 'mieren'],
	Vespidae: ['social wasps and relatives', 'Faltenwespen', 'plooivleugelwespen'],
	Vespa: ['hornets', 'Hornissen', 'hoornaars'],
	Ichneumonidae: ['ichneumon wasps', 'Schlupfwespen', 'sluipwespen'],
	// Flies
	Diptera: ['flies and mosquitoes', 'Fliegen und Mücken', 'vliegen en muggen'],
	Syrphidae: ['hoverflies', 'Schwebfliegen', 'zweefvliegen'],
	Culicidae: ['mosquitoes', 'Stechmücken', 'steekmuggen'],
	Tipulidae: ['crane flies', 'Schnaken', 'langpootmuggen'],
	Muscidae: ['house flies and relatives', 'Echte Fliegen', 'echte vliegen'],
	Calliphoridae: ['blowflies', 'Schmeißfliegen', 'bromvliegen'],
	// Beetles
	Coleoptera: ['beetles', 'Käfer', 'kevers'],
	Coccinellidae: ['ladybirds', 'Marienkäfer', 'lieveheersbeestjes'],
	Lucanidae: ['stag beetles', 'Schröter', 'vliegende herten'],
	Scarabaeidae: ['scarab beetles', 'Blatthornkäfer', 'bladsprietkevers'],
	Carabidae: ['ground beetles', 'Laufkäfer', 'loopkevers'],
	Cerambycidae: ['longhorn beetles', 'Bockkäfer', 'boktorren'],
	Chrysomelidae: ['leaf beetles', 'Blattkäfer', 'bladkevers'],
	Curculionidae: ['weevils', 'Rüsselkäfer', 'snuitkevers'],
	'Lucanus cervus': ['European stag beetle', 'Hirschkäfer', 'Vliegend hert'],
	// Butterflies and moths
	Lepidoptera: ['butterflies and moths', 'Schmetterlinge', 'vlinders'],
	Papilionoidea: ['butterflies', 'Tagfalter', 'dagvlinders'],
	Nymphalidae: ['brush-footed butterflies', 'Edelfalter', 'aurelia’s, parelmoervlinders en verwanten'],
	Pieridae: ['whites and yellows', 'Weißlinge', 'witjes'],
	Lycaenidae: ['blues, coppers and hairstreaks', 'Bläulinge', 'blauwtjes, vuurvlinders en kleine pages'],
	Sphingidae: ['hawkmoths', 'Schwärmer', 'pijlstaarten'],
	// Bugs
	Hemiptera: ['true bugs, cicadas and aphids', 'Wanzen, Zikaden und Pflanzenläuse', 'wantsen, cicaden en bladluizen'],
	Heteroptera: ['true bugs', 'Wanzen', 'wantsen'],
	Pentatomidae: ['shield bugs', 'Baumwanzen', 'schildwantsen'],
	Pyrrhocoridae: ['firebugs and relatives', 'Feuerwanzen', 'vuurwantsen'],
	Aphididae: ['aphids', 'Röhrenblattläuse', 'bladluizen'],
	// Grasshoppers, dragonflies and others
	Orthoptera: ['grasshoppers and crickets', 'Heuschrecken und Grillen', 'sprinkhanen en krekels'],
	Acrididae: ['grasshoppers', 'Feldheuschrecken', 'veldsprinkhanen'],
	Tettigoniidae: ['bush-crickets', 'Laubheuschrecken', 'sabelsprinkhanen'],
	Gryllidae: ['crickets', 'Grillen', 'krekels'],
	Gryllotalpidae: ['mole crickets', 'Maulwurfsgrillen', 'veenmollen'],
	Odonata: ['dragonflies and damselflies', 'Libellen', 'libellen'],
	Libellulidae: ['skimmers and darters', 'Segellibellen', 'korenbouten'],
	Mantodea: ['mantises', 'Fangschrecken', 'bidsprinkhanen'],
	Dermaptera: ['earwigs', 'Ohrwürmer', 'oorwormen'],
	Neuroptera: ['lacewings and relatives', 'Netzflügler', 'netvleugeligen'],
	Blattodea: ['cockroaches and termites', 'Schaben und Termiten', 'kakkerlakken en termieten'],
	Ephemeroptera: ['mayflies', 'Eintagsfliegen', 'eendagsvliegen'],
	Trichoptera: ['caddisflies', 'Köcherfliegen', 'schietmotten']
};

const byName = new Map<string, Partial<Record<Lang, string>>>();
for (const s of berlin.species) byName.set(s.name, s.common);
for (const [name, words] of Object.entries(NAMES)) byName.set(name, Object.fromEntries(LANGS.map((l, i) => [l, words[i]])));
for (const i of ITEMS) {
	if (i.kind === 'photo') byName.set(i.taxon, i.common);
	else if (!i.latin) byName.set(i.taxon, i.text);
}

/** What a taxon is called in `lang`, or failing that the nearest group above it with a name. */
export function commonName(taxon: Pick<Taxon, 'name' | 'classification'>, lang: Lang): string | null {
	// GBIF lists the lineage from the broadest group down.
	for (const name of [taxon.name, ...taxon.classification.map((c) => c.name).reverse()]) {
		const common = byName.get(name)?.[lang];
		if (common) return common;
	}
	return null;
}
