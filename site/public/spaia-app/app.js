// The page's two interactive figures. The bar chart's numbers are in the HTML;
// the habitat timeline is built from data.json, which build.py writes.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const el = (tag, attrs = {}, ...kids) => {
	const n = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (k === 'class') n.className = v;
		else if (k === 'text') n.textContent = v;
		else n.setAttribute(k, v);
	}
	n.append(...kids.filter((k) => k != null));
	return n;
};

// ------------------------------------------------------------------ insect mix

for (const fig of document.querySelectorAll('[data-mix]')) {
	const readout = fig.querySelector('.readout');
	const show = (pair) => {
		const [pitRate, pitIn] = pair.dataset.pit.split(' ');
		const [bedRate, bedIn] = pair.dataset.bed.split(' ');
		const part = (name, rate, seen, of) =>
			Number(rate) === 0
				? `${name} none, in 0 of ${of} counts.`
				: `${name} ${Number(rate).toFixed(2)} per five minutes, seen in ${seen} of ${of} counts.`;
		readout.innerHTML = '';
		readout.append(el('b', { text: pair.dataset.g + '. ' }), part('Kraft Pit', pitRate, pitIn, 20) + ' ' + part('Flower bed', bedRate, bedIn, 13));
	};
	for (const pair of fig.querySelectorAll('.pair')) {
		pair.addEventListener('mouseenter', () => show(pair));
		pair.addEventListener('focus', () => show(pair));
		pair.addEventListener('click', () => show(pair));
	}
}

// ------------------------------------------------------------------ habitat timeline

const PRESENCE = { present: 'present', absent: 'absent', unknown: 'unknown', not_assessable: 'not assessable' };
const decisive = (p) => p === 'present' || p === 'absent';

async function timeline(fig) {
	let data;
	try {
		data = await (await fetch(fig.dataset.timeline)).json();
	} catch {
		fig.replaceChildren(el('p', { class: 'fig-body small', text: "The timeline's data didn't load. The text below describes what it shows." }));
		return;
	}
	const { counts, features, groups } = data;
	let current = 0;
	let selected = null; // feature id of the selected cell

	// Control bar
	const range = el('input', { type: 'range', min: '0', max: String(counts.length - 1), value: '0', 'aria-label': 'Count' });
	const when = el('span', { class: 'when', 'aria-live': 'polite' });
	const prev = el('button', { class: 'step', type: 'button', 'aria-label': 'Previous count', text: '‹' });
	const next = el('button', { class: 'step', type: 'button', 'aria-label': 'Next count', text: '›' });
	const bar = el('div', { class: 'fig-bar' }, prev, range, next, when);

	// The photo and what the count recorded
	const img = el('img', { width: '480', height: '640', alt: '' });
	const scene = el('p', { class: 'scene' });
	const facts = el('dl');
	const note = el('p', { class: 'note' });
	const frame = el('div', { class: 'frame' }, img, el('div', {}, scene, facts, note));

	// The matrix
	const legend = el(
		'p',
		{ class: 'legend', style: 'margin:0 0 14px' },
		el('span', {}, el('i', { class: 'swatch-present' }), 'Present'),
		el('span', {}, el('i', { class: 'swatch-absent' }), 'Absent'),
		el('span', {}, el('i', { class: 'swatch-unknown' }), 'Unknown'),
		el('span', {}, el('i', { class: 'swatch-lab' }), 'Hand-labelled count'),
		el('span', {}, el('i', { class: 'swatch-off' }), 'Hand label disagrees')
	);
	const matrix = el('div', { class: 'matrix', style: `--n:${counts.length}`, role: 'grid', 'aria-label': 'Habitat features by count' });
	const heads = counts.map((c) => el('span', { class: 'h', title: day(c.date), text: String(Number(c.date.slice(8, 10))) }));
	matrix.append(el('span', { class: 'f', text: 'Day' }), ...heads);
	matrix.append(
		el('span', { class: 'f', text: 'Hand labels' }),
		...counts.map((c) => el('span', { class: 'lab' + (c.labels ? ' yes' : '') }))
	);
	const cells = new Map(); // `${feature}/${i}` -> button
	let group = null;
	for (const f of features) {
		if (f.group !== group) {
			group = f.group;
			matrix.append(el('span', { class: 'g', text: group }));
		}
		matrix.append(el('span', { class: 'f', title: f.label, text: f.label }));
		counts.forEach((c, i) => {
			const [presence] = c.model[f.id] ?? ['unknown'];
			const label = c.labels?.[f.id];
			const off = decisive(label) && decisive(presence) && label !== presence;
			const b = el('button', {
				type: 'button',
				class: (presence === 'present' ? 'present' : presence === 'absent' ? 'absent' : 'unknown') + (off ? ' off' : ''),
				'aria-label': `${f.label}, ${day(c.date)}: ${PRESENCE[presence] ?? presence}${off ? `, hand label ${label}` : ''}`,
				'aria-pressed': 'false'
			});
			b.addEventListener('click', () => {
				selected = f.id;
				go(i);
			});
			cells.set(`${f.id}/${i}`, b);
			matrix.append(b);
		});
	}
	const side = el('div', {}, legend, el('div', { class: 'matrix-wrap' }, matrix));
	const readout = el('div', { class: 'readout', 'aria-live': 'polite' });

	fig.replaceChildren(bar, el('div', { class: 'fig-body' }, frame, side), readout);

	const preload = (i) => {
		if (counts[i]) new Image().src = `img/kraft-pit/${counts[i].key}.webp`;
	};

	function describe() {
		const c = counts[current];
		readout.replaceChildren();
		if (!selected) {
			readout.append('Tap a cell for the model\'s evidence, and the hand label where there is one.');
			return;
		}
		const f = features.find((x) => x.id === selected);
		const [presence, condition, evidence] = c.model[f.id] ?? ['unknown', null, null];
		const label = c.labels?.[f.id];
		readout.append(
			el('b', { text: `${f.label}, ${day(c.date)}. ` }),
			`Model: ${PRESENCE[presence] ?? presence}${condition && presence === 'present' ? `, ${condition}` : ''}. `,
			evidence ? el('q', { text: evidence }) : null,
			evidence ? ' ' : null,
			label
				? `Hand label: ${PRESENCE[label] ?? label}${decisive(label) && decisive(presence) ? (label === presence ? ', agrees.' : ', disagrees.') : '.'}`
				: c.labels
					? 'No hand label for this feature.'
					: 'This count has no hand labels.',
			el('br'),
			el('span', { class: 'small', text: `Definition: ${f.definition}` })
		);
	}

	function go(i) {
		current = Math.max(0, Math.min(counts.length - 1, i));
		const c = counts[current];
		range.value = String(current);
		when.textContent = `${day(c.date)}, ${c.time}`;
		img.src = `img/kraft-pit/${c.key}.webp`;
		img.alt = `The Kraft Pit, photographed from above at the start of the count on ${day(c.date)}.`;
		scene.replaceChildren(el('b', { text: 'Model: ' }), c.scene);

		const total = c.groups.reduce((a, b) => a + b, 0);
		const seen = groups
			.map((g, k) => [g, c.groups[k]])
			.filter(([, n]) => n > 0)
			.map(([g, n]) => `${g} ${n}`)
			.join(', ');
		facts.replaceChildren(
			el('dt', { text: 'Counted' }),
			el('dd', { text: `${total} insects in ${c.minutes} minutes` }),
			el('dt', { text: 'Groups' }),
			el('dd', { text: seen || 'none' }),
			el('dt', { text: 'Weather' }),
			el('dd', { text: `${c.weather}, ${c.temp.toFixed(1)} °C` })
		);
		note.textContent = c.note ?? '';
		note.hidden = !c.note;

		heads.forEach((h, k) => h.classList.toggle('on', k === current));
		for (const [key, b] of cells) {
			const [fid, k] = key.split('/');
			b.setAttribute('aria-pressed', String(Number(k) === current && fid === selected));
		}
		describe();
		preload(current + 1);
		preload(current - 1);
	}

	range.addEventListener('input', () => go(Number(range.value)));
	prev.addEventListener('click', () => go(current - 1));
	next.addEventListener('click', () => go(current + 1));
	go(0);
}

for (const fig of document.querySelectorAll('[data-timeline]')) timeline(fig);
