import '@fontsource-variable/montserrat';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './app.css';
import { mount } from 'svelte';

const target = document.getElementById('app')!;
// The scoring page is a separate chunk, so participants don't download it.
if (location.pathname.startsWith('/admin')) import('./Admin.svelte').then((m) => mount(m.default, { target }));
else {
	document.documentElement.classList.add('participant');
	import('./App.svelte').then((m) => mount(m.default, { target }));
}
