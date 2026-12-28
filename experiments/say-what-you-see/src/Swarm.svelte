<script lang="ts">
	// One insect for everyone who has taken part, wandering about the home page.
	// They run from a finger. With nobody yet, a lone question mark wanders.
	import { insectFor, insectSrc, loadImage } from './insects';

	let { people, keepClear = '' }: { people: number; keepClear?: string } = $props();
	// `keepClear` selects text the insects should fade behind, so it stays readable.

	/** Phones struggle with more, and the page fills up. */
	const MOST = 140;

	interface Bug {
		img: HTMLImageElement;
		side: boolean;
		size: number;
		x: number;
		y: number;
		angle: number;
		speed: number;
		turn: number;
		fright: number;
		alpha: number;
	}

	let canvas: HTMLCanvasElement;

	$effect(() => {
		const ctx = canvas.getContext('2d')!;
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		let bugs: Bug[] = [];
		let w = 0;
		let h = 0;
		let frame = 0;
		let last = 0;
		let gone = false;
		let clear: { l: number; t: number; r: number; b: number }[] = [];

		const resize = () => {
			const dpr = Math.min(devicePixelRatio, 2);
			w = canvas.clientWidth;
			h = canvas.clientHeight;
			canvas.width = w * dpr;
			canvas.height = h * dpr;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			const box = canvas.getBoundingClientRect();
			clear = keepClear
				? [...document.querySelectorAll(keepClear)].map((el) => {
						// The words' own width, not their block's.
						const range = document.createRange();
						range.selectNodeContents(el);
						const r = range.getBoundingClientRect();
						return { l: r.left - box.left, t: r.top - box.top, r: r.right - box.left, b: r.bottom - box.top };
					})
				: [];
			if (still) draw();
		};
		const behindText = (b: Bug) => {
			const m = b.size / 2;
			return clear.some((c) => b.x > c.l - m && b.x < c.r + m && b.y > c.t - m && b.y < c.b + m);
		};

		function draw() {
			ctx.clearRect(0, 0, w, h);
			for (const b of bugs) {
				const target = behindText(b) ? 0.14 : 1;
				b.alpha = still ? target : b.alpha + (target - b.alpha) * 0.12;
				ctx.save();
				ctx.globalAlpha = b.alpha;
				ctx.translate(b.x, b.y);
				// Side views walk level and face the way they go; the rest turn as they crawl.
				if (b.side) ctx.scale(Math.cos(b.angle) > 0 ? -1 : 1, 1);
				else ctx.rotate(b.angle + Math.PI / 2);
				ctx.drawImage(b.img, -b.size / 2, -b.size / 2, b.size, b.size);
				ctx.restore();
			}
		}

		function step(t: number) {
			const dt = Math.min(0.05, (t - last) / 1000);
			last = t;
			for (const b of bugs) {
				b.turn += (Math.random() - 0.5) * 9 * dt;
				b.turn *= 0.98;
				b.fright = Math.max(0, b.fright - dt);
				b.angle += b.turn * dt * 2;
				const v = b.speed * (b.fright > 0 ? 9 : 1);
				b.x += Math.cos(b.angle) * v * dt;
				b.y += Math.sin(b.angle) * v * dt;
				// Off one edge, back on the other.
				const m = b.size;
				if (b.x < -m) b.x = w + m;
				if (b.x > w + m) b.x = -m;
				if (b.y < -m) b.y = h + m;
				if (b.y > h + m) b.y = -m;
			}
			draw();
			frame = requestAnimationFrame(step);
		}

		const scare = (e: PointerEvent) => {
			const r = canvas.getBoundingClientRect();
			const [px, py] = [e.clientX - r.left, e.clientY - r.top];
			for (const b of bugs) {
				if (Math.hypot(b.x - px, b.y - py) > 90) continue;
				b.angle = Math.atan2(b.y - py, b.x - px);
				b.fright = 0.9;
			}
		};

		const count = Math.min(people, MOST);
		const kinds = count
			? Array.from({ length: count }, (_, i) => insectFor(people - i))
			: [{ name: 'unknown', side: true }];
		const images = new Map([...new Set(kinds.map((k) => k.name))].map((n) => [n, loadImage(insectSrc(n))]));
		Promise.all(kinds.map(async (k) => ({ img: await images.get(k.name)!, side: 'side' in k && !!k.side })))
			.then((loaded) => {
				if (gone) return;
				resize();
				const base = count > 60 ? 34 : count > 20 ? 44 : 58;
				bugs = loaded.map((l) => ({
					...l,
					size: base * (0.8 + Math.random() * 0.5),
					x: Math.random() * w,
					y: Math.random() * h,
					angle: Math.random() * Math.PI * 2,
					speed: 12 + Math.random() * 22,
					turn: 0,
					fright: 0,
					alpha: 0
				}));
				if (still) draw();
				else frame = requestAnimationFrame((t) => ((last = t), step(t)));
			})
			.catch(() => {});

		const ro = new ResizeObserver(resize);
		ro.observe(canvas);
		void document.fonts.ready.then(resize);
		addEventListener('pointerdown', scare);
		return () => {
			gone = true;
			cancelAnimationFrame(frame);
			ro.disconnect();
			removeEventListener('pointerdown', scare);
		};
	});
</script>

<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
	canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
</style>
