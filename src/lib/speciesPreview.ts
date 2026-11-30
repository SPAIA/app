// Admin-only preview of the species card an observer could see after a voice
// count (see /admin/species-preview). The voice IDs below are made up, one per
// insect group, so every group's treatment can be judged. Everything else on
// the card (specimens, photos, seasons, 3D models) is looked up live.

export type SaidAs = 'latin' | 'common' | 'description';

/**
 * Where to zoom into a hand-picked photo: the animal's centre as a fraction of
 * the image, how far to zoom, and the image's width / height.
 */
export interface PhotoFocus {
	x: number;
	y: number;
	zoom: number;
	aspect: number;
}

export interface PreviewEntry {
	id: string;
	/** insect_types.name: the group the count already records. */
	group: string;
	/** What the observer said, as speech-to-text would give it. */
	said: string;
	saidLang: 'en' | 'nl' | 'de';
	/** How they identified it. The planned resolver derives confidence from this. */
	saidAs: SaidAs;
	quantity: number | 'vague';
	/** The name the resolver settled on. Can be above species ("Formicidae"). */
	name: string;
	/** English display name for the preview. */
	commonName: string;
	/** Seen as a larva: museum specimens are nearly always adults. */
	larva?: boolean;
	/**
	 * A hand-picked specimen photo (GBIF occurrence key). Automatic picks only
	 * accept images whose filename names a whole-animal view, because most
	 * specimen photos are labels, drawers, jars or slides. `media` selects one
	 * image of the record by a substring of its URL.
	 */
	photo?: { occurrence: number; media?: string; focus?: PhotoFocus };
	/**
	 * Hand-picked Sketchfab model, deliberately not always the same species,
	 * so the card's "same genus / same family" labelling can be judged.
	 * Chosen by hand because Sketchfab's text search returns
	 * Transformers for "bumblebee".
	 */
	model?: { uid: string; taxon: string };
}

export const PREVIEW_ENTRIES: PreviewEntry[] = [
	{
		id: 'bombus-terrestris',
		group: 'Bees',
		said: 'een aardhommel',
		saidLang: 'nl',
		saidAs: 'common',
		quantity: 1,
		name: 'Bombus terrestris',
		commonName: 'Buff-tailed bumblebee',
		model: { uid: 'ddac7c84d52b48aeb550176e19390a57', taxon: 'Bombus terrestris' } // ETAIN micro-CT, CC BY
	},
	{
		id: 'aglais-io',
		group: 'Butterflies',
		said: 'zwei Tagpfauenaugen',
		saidLang: 'de',
		saidAs: 'common',
		quantity: 2,
		name: 'Aglais io',
		commonName: 'Peacock butterfly',
		photo: { occurrence: 5761521900 }, // ETH Zürich, dorsal
		model: { uid: '12c12a40ae0542d1b3c410514c311beb', taxon: 'Vanessa atalanta' } // The Watt Institution, CC BY
	},
	{
		id: 'episyrphus-balteatus',
		group: 'Flies',
		said: 'a little hoverfly, orange with black double stripes',
		saidLang: 'en',
		saidAs: 'description',
		quantity: 1,
		name: 'Episyrphus balteatus',
		commonName: 'Marmalade hoverfly',
		model: { uid: '215c74ff0fdc4758adc561727c1cc447', taxon: 'Syrphus ribesii' } // DISC3D, CC BY
	},
	{
		id: 'coccinella-septempunctata',
		group: 'Beetles',
		said: 'lieveheersbeestje met zeven stippen',
		saidLang: 'nl',
		saidAs: 'common',
		quantity: 1,
		name: 'Coccinella septempunctata',
		commonName: 'Seven-spot ladybird',
		model: { uid: 'b14201002b5e4a22957819204be935d0', taxon: 'Tytthaspis sedecimpunctata' } // DISC3D, CC0
	},
	{
		id: 'formicidae',
		group: 'Ants',
		said: 'loads of ants on the path',
		saidLang: 'en',
		saidAs: 'description',
		quantity: 'vague',
		name: 'Formicidae',
		commonName: 'Ants',
		photo: { occurrence: 865163242, media: '_p_1' }, // AntWeb, Lasius niger from the Netherlands, profile
		model: { uid: '24fbfe01c291423c9299ec4963f29c4e', taxon: 'Odontomachus davidsoni' } // DISC3D, CC BY
	},
	{
		id: 'vespula-vulgaris',
		group: 'Wasps',
		said: 'eine Wespe, Vespula vulgaris',
		saidLang: 'de',
		saidAs: 'latin',
		quantity: 1,
		name: 'Vespula vulgaris',
		commonName: 'Common wasp',
		model: { uid: 'a59f6b5b50094940b75258a28e57c8c3', taxon: 'Vespula germanica' } // Peter_TR, CC BY
	},
	{
		id: 'araneus-diadematus',
		group: 'Spiders',
		said: 'kruisspin',
		saidLang: 'nl',
		saidAs: 'common',
		quantity: 1,
		name: 'Araneus diadematus',
		commonName: 'Garden cross spider',
		model: { uid: 'cbe47106f52f41adbc0b928d8b4d8a1e', taxon: 'Araneus ventricosus' } // ffish.asia, CC0
	},
	{
		id: 'pyrrhocoris-apterus',
		group: 'Bugs',
		said: 'Feuerwanzen, drei Stück',
		saidLang: 'de',
		saidAs: 'common',
		quantity: 3,
		name: 'Pyrrhocoris apterus',
		commonName: 'Firebug',
		model: { uid: '59fa16902b924d26bde9e626c76bb28d', taxon: 'Graphosoma lineatum' } // DISC3D, CC BY
	},
	{
		id: 'chorthippus-brunneus',
		group: 'Grasshoppers',
		said: 'Chorthippus brunneus',
		saidLang: 'en',
		saidAs: 'latin',
		quantity: 1,
		name: 'Chorthippus brunneus',
		commonName: 'Common field grasshopper',
		model: { uid: 'c6477f41cdea42e89acd2b9352562c42', taxon: 'Chorthippus biguttulus' } // DISC3D, CC0
	},
	{
		id: 'sympetrum-striolatum',
		group: 'Dragonflies',
		said: 'common darter',
		saidLang: 'en',
		saidAs: 'common',
		quantity: 1,
		name: 'Sympetrum striolatum',
		commonName: 'Common darter',
		model: { uid: '1495a31b31984559ad9d02aadfd81837', taxon: 'Sympetrum striolatum' } // EvoBiomech (scAnt), CC BY-NC
	},
	{
		id: 'tyria-jacobaeae',
		group: 'Caterpillars',
		said: 'rups van de sint-jacobsvlinder',
		saidLang: 'nl',
		saidAs: 'common',
		quantity: 1,
		name: 'Tyria jacobaeae',
		commonName: 'Cinnabar moth (caterpillar)',
		larva: true,
		// ETH Zürich drawer shot: the moth is small below the labels, so zoom in.
		photo: { occurrence: 5761498187, focus: { x: 0.521, y: 0.711, zoom: 2.75, aspect: 0.667 } }
		// No model on purpose: shows the card without 3D.
	},
	{
		id: 'forficula-auricularia',
		group: 'Other',
		said: 'ein Ohrwurm',
		saidLang: 'de',
		saidAs: 'common',
		quantity: 1,
		name: 'Forficula auricularia',
		commonName: 'Common earwig',
		model: { uid: 'c21d4ecd7ba84331a3ecf99448c465ff', taxon: 'Forficula auricularia' } // DISC3D, CC BY
	}
];

export const CONFIDENCE_BY_SAID_AS: Record<SaidAs, 'high' | 'medium' | 'low'> = {
	latin: 'high',
	common: 'medium',
	description: 'low'
};

/** How closely the 3D model's taxon matches the identified one. */
export type ModelMatch = 'species' | 'genus' | 'family' | 'order' | 'class' | 'distant';

export interface SpeciesCard {
	taxon: {
		key: number;
		name: string;
		rank: string;
		genus: string | null;
		family: string | null;
		order: string | null;
	};
	/** Best available specimen photo, from anywhere: nearby ones are rare. */
	photo: {
		url: string;
		/** Species in the photo, when the card is above species level or it differs. */
		taxon: string | null;
		publisher: string | null;
		license: string;
		catalogNumber: string | null;
		occurrenceUrl: string;
		/** Chosen by hand in PREVIEW_ENTRIES rather than picked automatically. */
		picked: boolean;
		focus: PhotoFocus | null;
	} | null;
	/** CC0 / CC BY photographed museum specimens of this taxon, worldwide. */
	photoCount: number;
	/** The museum specimen collected closest to the spot. */
	nearest: {
		distanceKm: number;
		locality: string | null;
		date: string | null;
		year: number | null;
		recordedBy: string | null;
		publisher: string | null;
		catalogNumber: string | null;
		lifeStage: string | null;
		occurrenceUrl: string;
	} | null;
	/** Preserved specimens with coordinates inside the radius searched. */
	nearbySpecimenCount: number;
	nearestSearchKm: number;
	/** GBIF records of any kind within SEASON_RADIUS_KM, Jan..Dec. */
	months: number[];
	model: {
		uid: string;
		taxon: string;
		name: string;
		author: string;
		authorUrl: string | null;
		license: string;
		commercialUse: boolean;
		thumbnail: string | null;
		embedUrl: string;
		viewerUrl: string;
		match: ModelMatch;
		/** The shared taxon at that level, e.g. "Syrphidae" for a family match. */
		matchTaxon: string | null;
	} | null;
}

export const SEASON_RADIUS_KM = 150;
