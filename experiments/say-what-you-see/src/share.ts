import { insectFor, insectSrc, loadImage } from './insects';

export interface Card {
	title: string;
	number: number | null;
	youAre: string;
	score: number;
	understood: string;
	mishearing: { label: string; read: string; heard: string } | null;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(' ')) {
		const longer = line ? `${line} ${word}` : word;
		if (line && ctx.measureText(longer).width > width) {
			lines.push(line);
			line = word;
		} else line = longer;
	}
	return [...lines, line];
}

/** A 1080 × 1350 picture of someone's result, for messages and social media. */
export async function drawCard(card: Card): Promise<Blob> {
	const canvas = document.createElement('canvas');
	canvas.width = 1080;
	canvas.height = 1350;
	const ctx = canvas.getContext('2d')!;
	const display = "'Montserrat Variable', sans-serif";
	const sans = "'IBM Plex Sans', sans-serif";
	await document.fonts.ready;
	ctx.fillStyle = '#f5f2e8';
	ctx.fillRect(0, 0, 1080, 1350);
	const insect = await loadImage(insectSrc(insectFor(card.number ?? 1).name));
	ctx.drawImage(insect, 640, 60, 380, 380);

	const say = (text: string, y: number, font: string, colour: string, leading: number, width = 920) => {
		ctx.font = font;
		ctx.fillStyle = colour;
		for (const line of wrap(ctx, text, width)) {
			ctx.fillText(line, 80, y);
			y += leading;
		}
		return y;
	};
	say('SPAIA', 76, `800 32px ${display}`, '#092565', 38, 560);
	say(card.title, 175, `800 84px ${display}`, '#092565', 96, 560);
	if (card.number) say(`${card.youAre} ${card.number}`, 440, `500 36px ${sans}`, '#47617b', 44, 560);
	ctx.font = `800 260px ${display}`;
	ctx.fillStyle = '#00865f';
	ctx.fillText(`${card.score}/5`, 66, 730);
	say(card.understood, 800, `500 44px ${sans}`, '#092565', 54);
	if (card.mishearing) {
		ctx.fillStyle = '#0c2464';
		ctx.beginPath();
		ctx.roundRect(50, 890, 980, 310, 40);
		ctx.fill();
		say(card.mishearing.label, 955, `500 32px ${sans}`, '#9db2dc', 40, 880);
		say(card.mishearing.read, 1020, `500 44px ${sans}`, '#e9f0fb', 50, 880);
		const heard = card.mishearing.heard.length > 60 ? `${card.mishearing.heard.slice(0, 58)}…` : card.mishearing.heard;
		say(`“${heard}”`, 1095, `800 ${heard.length > 26 ? 44 : 60}px ${display}`, '#3cf4a2', 56, 880);
	}
	say(location.host, 1285, `500 36px ${sans}`, '#47617b', 40);
	return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No image'))), 'image/png'));
}

/** Opens the share sheet, or saves the picture and copies the link. False when nothing was shared. */
export async function share(image: Blob, text: string, url: string): Promise<'shared' | 'saved' | false> {
	const file = new File([image], 'say-what-you-see.png', { type: 'image/png' });
	if (navigator.canShare?.({ files: [file] })) {
		try {
			await navigator.share({ files: [file], text: `${text} ${url}` });
			return 'shared';
		} catch (e) {
			if ((e as Error).name === 'AbortError') return false;
		}
	}
	const a = document.createElement('a');
	a.href = URL.createObjectURL(image);
	a.download = file.name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
	await navigator.clipboard?.writeText(`${text} ${url}`).catch(() => {});
	return 'saved';
}
