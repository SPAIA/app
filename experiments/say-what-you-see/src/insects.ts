// The insect each participant becomes. Drawn from above, head up, except the two marked as side views.
export const INSECTS = [
	{ name: 'bee' },
	{ name: 'beetle' },
	{ name: 'butterfly' },
	{ name: 'ant', side: true },
	{ name: 'dragonfly' },
	{ name: 'truebug' },
	{ name: 'fly' },
	{ name: 'grasshopper', side: true },
	{ name: 'wasp' }
] as const;

export const insectFor = (number: number) => INSECTS[(number - 1) % INSECTS.length];
export const insectSrc = (name: string) => `/insects/${name}.webp`;

export function loadImage(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = reject;
		img.src = src;
	});
}
