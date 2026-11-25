<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent, CardHeader, CardTitle } from '$lib/components/ui/card';

  const steps = [
    { number: '01', title: 'Find your spot', body: 'Choose one small piece of the planet you care about.', motif: 'spot' },
    { number: '02', title: 'Notice what changes', body: 'Return each week. Take a photo, notice what is new.', motif: 'plant' },
    { number: '03', title: 'Count tiny visitors', body: 'Spend five minutes counting insects. No names needed.', motif: 'insect' },
    { number: '04', title: 'Keep the story going', body: 'Review your visit, share a thought, and come back soon.', motif: 'journal' }
  ] as const;

  const chartBars = [32, 48, 41, 69, 55, 83, 72];
</script>

<svelte:head>
  <title>Get to know one square metre of the planet | SPAIA</title>
  <meta name="description" content="Five minutes a week to reconnect with nature. Watch a small place change, count its insect visitors, and help us understand the living world." />
</svelte:head>

<div class="home-page relative isolate overflow-hidden bg-background text-foreground">
  <header class="flex items-center justify-between gap-3 px-5 py-5">
    <a href="/" class="font-display text-2xl font-black tracking-[-0.075em]" aria-label="SPAIA home">SPAIA</a>
    <Button href="/explore" size="sm" class="rounded-full">Start observing <span aria-hidden="true">↗</span></Button>
  </header>

  <main>
    <section class="relative px-5 pt-9 pb-6" aria-labelledby="hero-title">
      <p class="mb-4 font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">Observe · Connect · Understand</p>
      <h1 id="hero-title" class="relative z-10 max-w-sm font-display text-[clamp(2.6rem,12vw,4.25rem)] leading-[0.99] font-extrabold tracking-[-0.07em]">
        Get to know <span class="text-[#17996b] dark:text-accent">one square metre</span> of the planet.
      </h1>
      <p class="relative z-10 mt-5 max-w-xs text-[15px] leading-relaxed text-muted-foreground">Five minutes a week to reconnect with nature, see what changes, and help us understand the living world.</p>
      <div class="relative z-10 mt-6 flex flex-wrap gap-2">
        <Button href="/explore" class="rounded-full">Find a spot <span aria-hidden="true">↗</span></Button>
        <Button href="#how-it-works" variant="outline" class="rounded-full">How it works</Button>
      </div>
      <!-- Screen-print illustration: shapes, halftone, and deliberate overprint, not a photograph. -->
      <div class="relative mt-8 h-[250px] overflow-hidden rounded-2xl bg-[#e8f3ec] dark:bg-[#142b47]" aria-hidden="true">
        <div class="print-noise absolute inset-0 opacity-40"></div>
        <svg viewBox="0 0 400 250" class="absolute inset-0 h-full w-full" role="img">
          <defs>
            <pattern id="dots" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.9" fill="#0C2464" opacity=".45" /></pattern>
            <pattern id="mintDots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#3CF4A2" opacity=".85" /></pattern>
          </defs>
          <g transform="translate(16 24)" opacity=".6" fill="#B7B7B7"><path d="M40 190Q-10 96 44 16Q100 88 40 190Z"/><path d="M70 203Q60 90 122 40Q150 130 70 203Z"/></g>
          <g transform="translate(194 40) rotate(20)">
            <path d="M5 178C-63 117-58 59-15 23C-8 80 12 99 5 178Z" fill="#3CF4A2" opacity=".8"/>
            <path d="M17 184C86 99 82 47 43 10C40 86 15 105 17 184Z" fill="url(#mintDots)"/>
            <path d="M5 178C-63 117-58 59-15 23C-8 80 12 99 5 178Z" fill="url(#dots)"/>
            <path d="M10 205L12 30" stroke="#0C2464" stroke-width="3" stroke-linecap="round"/>
          </g>
          <g transform="translate(155 67) rotate(-14)" fill="#0C2464">
            <ellipse cx="45" cy="110" rx="39" ry="68" fill="url(#dots)" stroke="#0C2464" stroke-width="5"/>
            <ellipse cx="45" cy="110" rx="19" ry="56" fill="#0C2464" opacity=".65"/>
            <path d="M22 58Q6 37 19 23L4 5M69 58Q88 37 75 23L91 5" fill="none" stroke="#0C2464" stroke-width="11" stroke-linecap="round"/>
            <path d="M12 84L-14 60M12 123L-19 126M21 149L-11 178M79 84L105 60M79 123L110 126M70 149L102 178" fill="none" stroke="#0C2464" stroke-width="5" stroke-linecap="round"/>
            <path d="M45 52Q25 55 26 74L64 74Q64 55 45 52Z" fill="#0C2464"/>
          </g>
          <path d="M0 217Q115 185 190 224T400 199V250H0Z" fill="#3CF4A2" opacity=".55"/>
          <path d="M0 232Q140 190 270 230T400 224" stroke="#0C2464" stroke-width="3" fill="none" opacity=".35"/>
        </svg>
        <span class="absolute right-4 bottom-3 font-mono text-[10px] tracking-[.14em] text-[#0C2464]">ONE SQUARE METRE AT A TIME</span>
      </div>
    </section>

    <section id="how-it-works" class="scroll-mt-6 px-5 py-10" aria-labelledby="steps-title">
      <div class="mb-5 flex items-end justify-between gap-4">
        <h2 id="steps-title" class="font-display text-3xl font-extrabold tracking-tight">How it works</h2>
        <span class="font-mono text-[10px] text-muted-foreground">A WEEKLY RITUAL</span>
      </div>
      <div class="grid grid-cols-2 gap-3">
        {#each steps as step}
          <Card class="overflow-hidden border-border/60 bg-card shadow-none">
            <CardHeader class="gap-2 px-4 pt-4 pb-1">
              <span class="font-mono text-xs text-muted-foreground">{step.number}</span>
              <CardTitle class="text-base leading-tight">{step.title}</CardTitle>
            </CardHeader>
            <CardContent class="px-4 pb-4">
              <p class="min-h-[76px] text-xs leading-relaxed text-muted-foreground">{step.body}</p>
              <div class="relative mt-3 flex h-20 items-end justify-center overflow-hidden rounded-lg bg-secondary/60" aria-hidden="true">
                {#if step.motif === 'spot'}
                  <div class="mb-0 h-12 w-24 rotate-[-7deg] border-[5px] border-accent bg-accent/20 shadow-[12px_-10px_0_-3px_#0C2464]"></div>
                {:else if step.motif === 'plant'}
                  <span class="text-6xl leading-none text-primary">✳</span>
                {:else if step.motif === 'insect'}
                  <span class="font-display text-6xl font-bold text-primary">✦</span><span class="-ml-3 mb-3 text-3xl text-[#17996b]">✳</span>
                {:else}
                  <div class="mb-[-9px] h-20 w-16 rotate-6 rounded-t-xl border-4 border-primary bg-background p-2"><div class="mt-2 h-2 w-8 rounded-full bg-accent"></div><div class="mt-2 h-1 w-10 bg-muted-foreground/30"></div><div class="mt-2 h-1 w-7 bg-muted-foreground/30"></div></div>
                {/if}
                <div class="print-noise pointer-events-none absolute inset-0 opacity-35"></div>
              </div>
            </CardContent>
          </Card>
        {/each}
      </div>
    </section>

    <section class="bg-secondary/60 px-5 py-10" aria-labelledby="patterns-title">
      <p class="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">The bigger picture</p>
      <h2 id="patterns-title" class="font-display text-3xl font-extrabold tracking-tight">See the patterns</h2>
      <p class="mt-2 text-sm leading-relaxed text-muted-foreground">When we return to the same places, small observations begin to tell bigger stories.</p>
      <Card class="mt-5 overflow-hidden shadow-none">
        <CardHeader class="pb-0"><CardTitle class="text-lg">Insect activity over time</CardTitle><p class="text-xs text-muted-foreground">Illustrative example, not live measurements.</p></CardHeader>
        <CardContent>
          <div class="flex h-44 items-end gap-2 border-b border-border pt-5" role="img" aria-label="Illustrative bar chart showing insect activity fluctuating across seven visits">
            {#each chartBars as height, index}
              <div class="flex h-full flex-1 flex-col justify-end gap-2">
                <div class="chart-ink relative min-h-1 rounded-t-sm bg-accent" style={`height: ${height}%`}><div class="absolute inset-x-0 top-0 h-[3px] bg-primary"></div></div>
                <span class="text-center font-mono text-[9px] text-muted-foreground">{index + 1}</span>
              </div>
            {/each}
          </div>
          <p class="mt-3 text-xs text-muted-foreground">Each visit is a new glimpse into the life of a place.</p>
        </CardContent>
      </Card>
    </section>

    <section class="px-5 py-10" aria-labelledby="network-title">
      <p class="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Together we notice more</p>
      <h2 id="network-title" class="font-display text-3xl font-extrabold tracking-tight">An observation network</h2>
      <p class="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">A garden. A balcony. A roadside verge. Little places become part of a bigger picture when people keep coming back.</p>
      <div class="relative mt-5 overflow-hidden rounded-2xl bg-[#e5f1ed] p-3 dark:bg-[#173054]">
        <svg class="w-full" viewBox="0 0 340 220" role="img" aria-label="Illustrative connected observation locations across a stylized city map">
          <g fill="none" stroke="#B7B7B7" stroke-width="9" opacity=".65"><path d="M-20 44L356 134M-10 176L356 44M46 -20L111 244M247 -20L199 244M-20 108L355 211"/></g>
          <path d="M-20 150Q110 70 195 152T360 100" stroke="#0C2464" stroke-width="16" fill="none" opacity=".8"/>
          <g fill="#3CF4A2" opacity=".6"><ellipse cx="68" cy="42" rx="52" ry="24"/><ellipse cx="263" cy="72" rx="54" ry="35"/><ellipse cx="165" cy="181" rx="63" ry="31"/></g>
          <path d="M64 49L165 182L265 72L293 170L64 49" fill="none" stroke="#0C2464" stroke-width="2" stroke-dasharray="4 5"/>
          {#each [{x:64,y:49},{x:165,y:182},{x:265,y:72},{x:293,y:170}] as point}
            <circle cx={point.x} cy={point.y} r="12" fill="#0C2464" stroke="#fff" stroke-width="3"/><circle cx={point.x} cy={point.y} r="4" fill="#3CF4A2"/>
          {/each}
          <g fill="#0C2464" font-size="10" font-family="sans-serif" font-weight="600"><text x="24" y="27">PARK</text><text x="232" y="44">BALCONY</text><text x="118" y="210">GARDEN</text></g>
        </svg>
        <div class="print-noise pointer-events-none absolute inset-0 opacity-25"></div>
      </div>
      <p class="mt-2 font-mono text-[10px] text-muted-foreground">Illustrative network concept, not a geographic map.</p>
      <Button href="/explore" variant="outline" class="mt-4 w-full rounded-full">Explore real places <span aria-hidden="true">↗</span></Button>
    </section>

    <section class="mx-5 mb-8 rounded-2xl bg-primary px-6 py-8 text-primary-foreground">
      <p class="font-mono text-[10px] uppercase tracking-widest opacity-80">Start small</p>
      <h2 class="mt-3 font-display text-3xl leading-tight font-extrabold">One small place.<br />A living story.</h2>
      <p class="mt-3 text-sm opacity-85">Five minutes. Every week. See what you discover.</p>
      <Button href="/explore" class="mt-5 w-full rounded-full bg-accent text-accent-foreground hover:bg-accent/90">Start observing <span aria-hidden="true">↗</span></Button>
    </section>
  </main>
  <footer class="border-t border-border px-5 py-6 text-xs text-muted-foreground"><a href="/" class="font-display font-extrabold text-foreground">SPAIA</a><span class="ml-3">Observe · Connect · Understand</span></footer>
</div>

<style>
  .home-page { font-family: var(--font-sans); }
  .font-display { font-family: var(--font-display); }
  .print-noise { background-image: radial-gradient(#0c2464 0.65px, transparent 0.9px); background-size: 5px 5px; mix-blend-mode: multiply; }
  .chart-ink { background-image: radial-gradient(#0c2464 0.8px, transparent 1px); background-size: 5px 5px; }
</style>
