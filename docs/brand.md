<script setup>
import { withBase } from 'vitepress';

const treatments = [
  { key: 'original', label: 'Original (light treatment)' },
  { key: 'dark-golden-blond', label: 'Golden blond, lighter peach face' },
  { key: 'dark-honey-hazel', label: 'Honey light brown / hazel' },
  { key: 'dark-ash-blue-grey', label: 'Ash light brown / blue-grey' },
  { key: 'dark-chestnut-green', label: 'Light chestnut / green' },
  { key: 'dark-sand-amber', label: 'Dark blond sand / amber' },
];
const logo = (key) => `saivage-${key}.svg`;
const badge = (key) => `made-with-saivage-${key}.svg`;
const asset = (filename) => withBase(`/brand/${filename}`);
const published = (filename) => `https://salva.github.io/saivage-v3/brand/${filename}`;
const markdown = (key) => `![Saivage](${published(logo(key))})\n\n![Made with Saivage](${published(badge(key))})`;
const html = (key) => `<img src="${published(logo(key))}" alt="Saivage" width="64" height="64" style="image-rendering: pixelated;">\n<img src="${published(badge(key))}" alt="Made with Saivage" width="210" height="44">`;
</script>

# Brand assets

## For projects made with Saivage

Made your project with Saivage? [Choose a matching logo and badge](#choose-a-pair)
against your page background. Download the badge SVG beside your README and
embed it with its filename, for example:

```markdown
![Made with Saivage](./made-with-saivage-original.svg)
```

To use the published files instead, open **Copy embedding examples** below
your chosen pair and copy the badge line for Markdown or HTML. This sample
switches from original to golden blond with the site's theme:

<div class="brand-usage">
  <img class="light-only" :src="asset(badge('original'))" alt="Made with Saivage — original" width="210" height="44">
  <img class="dark-only" :src="asset(badge('dark-golden-blond'))" alt="Made with Saivage — golden blond" width="210" height="44">
</div>

## Choose a pair

Compare each of the six pairs on both light and dark surfaces regardless of
the current theme. All twelve files ship with the UI and docs.

| Treatment / usage | Logo | Matching badge |
| --- | --- | --- |
| Original — product default / light docs | `saivage-original.svg` | `made-with-saivage-original.svg` |
| Golden blond — dark docs | `saivage-dark-golden-blond.svg` | `made-with-saivage-dark-golden-blond.svg` |
| Honey light brown / hazel — explicit choice | `saivage-dark-honey-hazel.svg` | `made-with-saivage-dark-honey-hazel.svg` |
| Ash light brown / blue-grey — explicit choice | `saivage-dark-ash-blue-grey.svg` | `made-with-saivage-dark-ash-blue-grey.svg` |
| Light chestnut / green — explicit choice | `saivage-dark-chestnut-green.svg` | `made-with-saivage-dark-chestnut-green.svg` |
| Dark blond sand / amber — explicit choice | `saivage-dark-sand-amber.svg` | `made-with-saivage-dark-sand-amber.svg` |

<div class="brand-gallery">
  <section v-for="t in treatments" :key="t.key" class="brand-treatment" :aria-labelledby="`brand-${t.key}`">
    <h2 :id="`brand-${t.key}`">{{ t.label }}</h2>
    <p class="brand-downloads">
      <a :href="asset(logo(t.key))" download>Download {{ t.label }} logo (SVG)</a>
      <a :href="asset(badge(t.key))" download>Download {{ t.label }} badge (SVG)</a>
    </p>
    <div v-for="surface in ['light', 'dark']" :key="surface" class="brand-sample" :class="`brand-sample-${surface}`" :data-surface="surface">
      <p>{{ surface === 'light' ? 'Light' : 'Dark' }} sample surface</p>
      <div class="brand-icons">
        <figure v-for="size in [32, 64, 128]" :key="size">
          <img :src="asset(logo(t.key))" :alt="`Saivage — ${t.label}, ${size} pixels, ${surface} surface`" :width="size" :height="size" :style="{ width: `${size}px`, height: `${size}px` }">
          <figcaption>{{ size }}×{{ size }}</figcaption>
        </figure>
      </div>
      <img class="brand-badge" :src="asset(badge(t.key))" :alt="`Made with Saivage — ${t.label}, ${surface} surface`" width="210" height="44">
    </div>
    <details class="brand-embed">
      <summary>Copy embedding examples — {{ t.label }}</summary>
      <p>Markdown</p>
      <pre><code>{{ markdown(t.key) }}</code></pre>
      <p>HTML (explicit integer dimensions)</p>
      <pre><code>{{ html(t.key) }}</code></pre>
    </details>
  </section>
</div>

## Use the files

### Where to point the image

- **Downloaded:** use a path relative to your document, such as
  `./saivage-original.svg` or `./made-with-saivage-original.svg`.
- **Published:** the gallery's copy examples use absolute URLs under
  `https://salva.github.io/saivage-v3/brand/`.
- **On an instance:** the UI and standalone Vite development server use
  `/<filename>` on their own origin. Documentation previews and downloads
  use `<docs-base>brand/<filename>`, for example `/docs/brand/saivage-original.svg`.

### Size and alt text

Keep `alt="Saivage"` for the logo and `alt="Made with Saivage"` for the badge.
For crisp icons, use integer multiples of 32 pixels (32, 64 or 128) and
`image-rendering: pixelated`. The SVG artwork also retains `crispEdges`.
Keep badges at their native 210×44 dimensions; do not squeeze either asset to a
fractional size. The previews wrap rather than shrink on narrow screens.

### Artwork

Use `<img>` rather than inline SVG to keep IDs and palette styles separate.
The original SVG is unchanged. The five dark variants keep its 244 rectangles
in order and recolor regions with embedded CSS. Each logo has a 32×32 viewBox.
The badges use native-scale artwork and system fonts, so lettering can vary.
The files require no scripts, external fonts, stylesheets or images.

<style>
.brand-gallery .brand-treatment { margin-block: 2rem; }
.brand-downloads { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; }
.brand-sample { padding: 16px; margin-block: 12px; border: 1px solid #777; border-radius: 8px; }
.brand-sample-light { background: #f5f5f7; color: #20212a; }
.brand-sample-dark { background: #171820; color: #f5f5f7; }
.brand-icons { display: flex; flex-wrap: wrap; align-items: end; gap: 16px; margin-block: 16px; }
.brand-icons figure { margin: 0; flex: 0 0 auto; }
.brand-icons figcaption { font-size: 12px; line-height: 24px; }
.brand-gallery .brand-icons img { max-width: none; image-rendering: pixelated; }
.brand-gallery img.brand-badge { width: 210px; height: 44px; max-width: none; }
.brand-embed pre { overflow-x: auto; padding: 12px; background: var(--vp-code-block-bg); font-size: 12px; }
.brand-embed summary { cursor: pointer; }
</style>
