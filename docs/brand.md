# Brand guide

[Open the visual guide](brand/index.html) to see the artwork at actual sizes, compare both themes and inspect the working specimens. The page opens directly from disk. [Light preview](brand/light.jpg) · [Dark preview](brand/dark.jpg)

Copper changes colour with exposure. The green surface that develops is called verdigris. Project memory ages too: a workaround can outlive its cause, while an old decision can still explain the shape of a system.

The mark is a folded V with a separate copper facet above its opening. The gap keeps the two surfaces legible in one ink. Keep at least one facet-height of clear space around the mark and wordmark. Minimum display sizes are 16 px square for the mark and 150 px wide for the wordmark. Use the square mark alone in a tab or toolbar.

Use the light artwork on pale paper, the dark artwork on dark surfaces, and the mono files for single-ink printing. Preserve the facet, aspect ratio and clear space. Avoid shadows, outlines and placing either lockup over a busy image. Use a solid ink for print.

## Colour

The material ramp runs from raw copper through burnished copper, weathered brown and patina to deep green. Use the ramp for illustration. For text and controls, pick the semantic token for the current theme. Pair warning, danger and success colours with a label or symbol.

The terminal cannot know whether its background is light or dark, so the CLI uses mid tones: burnished (#BC7049) for copper, patina (#59937A) for green, line (#788D80) for muted text and #CD6F6A, halfway between the two danger tokens, for errors. Colour normally follows TTY detection. A nonempty `NO_COLOR` disables styling. Otherwise a nonzero `FORCE_COLOR` enables it even on a pipe or a dumb terminal.

WCAG contrast ratios below use the light paper (#F7F5EB) and dark paper (#112522) backgrounds. Normal text targets 4.5:1. The line token is for control boundaries with a 3:1 target.

| Role | Light | Ratio | Dark | Ratio |
|---|---|---:|---|---:|
| ink | #172F2B | 13.00 | #EDF1E6 | 13.97 |
| muted | #4A625A | 6.03 | #AEC1B5 | 8.46 |
| accent | #17604F | 6.81 | #88D0B1 | 8.92 |
| copper | #894327 | 6.64 | #EBA782 | 7.92 |
| success | #216241 | 6.65 | #9ED4A5 | 9.47 |
| warning | #805010 | 6.25 | #E7C17F | 9.40 |
| danger | #9B3534 | 6.51 | #FFAAA0 | 8.78 |
| line | #788D80 | 3.25 | #758F80 | 4.57 |

### Finding types

Each finding type has a glyph of its own shape and a written name, so colour is never the only cue. Types reuse a semantic token where the meaning matches: verdigris for settled decisions, warning for pitfalls and danger for bugs. Patterns, workarounds and context take three tokens added for them: azurite, brass and pewter, other colours that copper weathers or alloys into, chosen to stay apart from each other and from the semantic tokens. Untyped findings use the line token darkened 15% towards ink, so their glyph still reaches 3:1 on its badge tint. The viewer tests check 3:1 for every type on paper, surface and badge, 4.5:1 for badge text, and an OKLab distance of at least 8 (×100) between any two types in each theme. Ratios below are against each theme's paper.

| Type | Token | Light | Ratio | Dark | Ratio |
|---|---|---|---:|---|---:|
| decision | accent | #17604F | 6.81 | #88D0B1 | 8.92 |
| pitfall | warning | #805010 | 6.25 | #E7C17F | 9.40 |
| pattern | azurite | #1F5781 | 7.02 | #78C2E6 | 8.13 |
| bug | danger | #9B3534 | 6.51 | #FFAAA0 | 8.78 |
| workaround | brass | #566D27 | 5.32 | #ADC367 | 8.22 |
| context | pewter | #5B5D69 | 5.98 | #C6D1E9 | 10.44 |
| none | line 85% with ink | #697F73 | 3.93 | #879E8F | 5.58 |

### Viewer shades

The viewer loads `tokens.css` and builds every other colour from tokens with `color-mix()` in sRGB, so a token change carries through. Its stylesheet holds no hand-typed colours apart from white and black in the print sheet and the switch knob.

- **Surfaces:** in light, paper mixed 6% (surface-3), 21% (border) and 48% (strong border) towards the weathered ramp tone; the raised surface is half paper, half surface. In dark, surface mixed 3% and 8% towards ink, and 22% and 45% towards line.
- **Hover and soft fills:** accent and copper mixed 16–20% towards black in light or white in dark for hover. Soft fills are 12–15% of accent, copper, danger or warning over surface in light, or over transparency in dark.
- **Text on fills:** white on accent and copper in light. Dark paper on accent, and raw copper 30% with black on copper, in dark.
- **Shadows and backdrop:** ink at 6–36% opacity in light, black in dark.
- **Age ramp:** the five ramp tokens in light. In dark, the copper and accent tokens at the ends, with 25%, 50% and 75% mixes between them.
- **Graph:** the raised surface (light) or paper 60% with surface (dark) as ground, line for edges, and weathered or line mixes for term chips.
- **Patina textures:** the noise filter uses the verdigris (light) or dark accent channels. The blooms are patina, verdigris, burnished or the dark accent and copper at 3.5–16% opacity.

## Type, spacing and motion

Use the system sans serif for controls and prose, Georgia with a serif fallback for titles, and system monospace for IDs, commands and paths. The spacing scale starts at 4 px at the default root size. Use the small radius on controls and the panel radius on cards. Honour reduced motion. The CSS sets transition durations to zero.

## Voice

Write in the language of the work. “Marked task done” confirms an action. “Choose a project first” gives the reader a next step. Preserve record IDs in diagnostic output. Keep celebrations, metaphors and unexplained severity colours out of operational messages.

[Vector and raster artwork](../assets/brand/) · [CSS tokens](../assets/brand/tokens.css) · [JSON tokens](../assets/brand/tokens.json)

## Artwork inventory

| Files | Use |
|---|---|
| [Light mark](../assets/brand/mark-light.svg) · [Light wordmark](../assets/brand/wordmark-light.svg) | Two inks on paper or another pale, quiet background. |
| [Dark mark](../assets/brand/mark-dark.svg) · [Dark wordmark](../assets/brand/wordmark-dark.svg) | Pale green and copper on a deep background. |
| [Mono mark](../assets/brand/mark-mono.svg) · [Mono wordmark](../assets/brand/wordmark-mono.svg) | One-ink print and inline SVG. Both parts use `currentColor` when embedded inline. |
| [Scalable favicon](../assets/brand/favicon.svg) · [16 px](../assets/brand/favicon-16.png) · [32 px](../assets/brand/favicon-32.png) | Browser tabs and small square icon slots. Use the tile with its built-in background. |
| [180 px](../assets/brand/favicon-180.png) · [512 px](../assets/brand/favicon-512.png) | Touch icons and larger app tiles. Use the matching raster size when the host asks for PNG. |
| [Social card artwork](../assets/brand/social-card.svg) · [Sharing image](../assets/brand/social-card.png) | Use the 1200 × 630 PNG for a link preview. Preserve the full frame so cropping leaves the title and facet intact. |
| [Stylesheet](../assets/brand/tokens.css) · [Token data](../assets/brand/tokens.json) | Browser custom properties and the corresponding values for other renderers. |

## Usage checklist

| Do | Avoid |
|---|---|
| Scale the complete mark proportionally. | Stretching its arms to fill a rectangular slot. |
| Pick the supplied light, dark or mono variant. | Recolouring one facet to match a project. |
| Keep the silhouette flat and crisp. | Drop shadows and outlines. |
| Leave a quiet field around the mark. | Stripes, textures or text through its opening. |
| Choose inks that remain legible against the ground. | Fading the whole mark to indicate inactivity. |

## Apply the tokens

Load the token stylesheet before component styles. Use a semantic colour on its corresponding ground and let the stylesheet select its dark value. Dark values follow the system setting; a page that offers its own theme switch sets `data-theme="dark"` or `data-theme="light"` on the root element, and the tokens follow that instead. Pair finding types with a written name or shape. Use the five material-ramp colours for age and show a date when the exact age matters.

```css
.finding {
  background: var(--vg-surface);
  color: var(--vg-ink);
  border: 1px solid var(--vg-line);
  border-radius: var(--vg-radius-panel);
  padding: var(--vg-space-4);
  font-family: var(--vg-font-body);
}
```

## Rebuild and audit

From the repository root:

```sh
node docs/brand/render.mjs
node docs/brand/check.mjs
```

The renderer embeds the artwork and token stylesheet in the page and calculates WCAG contrast from linearized sRGB. The audit checks the viewer stylesheet, page and scripts, the CLI palette, asset links and the freshness of the specimens. In the viewer it accepts token variables, `color-mix()` of tokens, white, black and transparency. In the CLI it also accepts the danger midpoint (half steps rounded down). Unmapped literals are reported with source lines and give the audit a nonzero exit code. `npm test` runs the audit.
