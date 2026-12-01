// The toggle group's default "on" state is a muted fill, which disappears on
// a highlighted row and is easy to miss anywhere. Labelling needs the chosen
// answer to be obvious at a glance, so eval toggles use the solid primary.
export const TOGGLE_ON =
	'data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary data-[state=on]:hover:text-primary-foreground';

/** The 1–9 key hint inside a toggle; stays readable on the solid fill. */
export const TOGGLE_KEY_HINT =
	'font-mono text-[10px] font-medium text-muted-foreground group-data-[state=on]/toggle:text-primary-foreground/70';
