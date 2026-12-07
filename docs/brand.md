# Brand guide

Copper changes colour with exposure. The green surface that develops is called verdigris. Project memory ages too: a workaround can outlive its cause, while an old decision can still explain the shape of a system.

The mark is a folded V with a separate copper facet above its opening. The gap keeps the two surfaces legible in one ink. Keep at least one facet-height of clear space around the mark and wordmark. Minimum display sizes are 16 px square for the mark and 150 px wide for the wordmark. Use the square mark alone in a tab or toolbar.

Use the light artwork on pale paper, the dark artwork on dark surfaces, and the mono files for single-ink printing. Preserve the facet, aspect ratio and clear space. Avoid shadows, outlines and placing either lockup over a busy image. Use a solid ink for print.

## Colour

The material ramp runs from raw copper through burnished copper, weathered brown and patina to deep green. Use the ramp for illustration. For text and controls, pick the semantic token for the current theme. Pair warning, danger and success colours with a label or symbol.

The terminal cannot know whether its background is light or dark, so the CLI uses mid tones: burnished (#BC7049) for copper, patina (#59937A) for green, line (#788D80) for muted text and #CD6F6A, halfway between the two danger tokens, for errors. Colour is off when output is not a terminal, when `NO_COLOR` is set or when `TERM` is `dumb`.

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

## Type, spacing and motion

Use the system sans serif for controls and prose, Georgia with a serif fallback for titles, and system monospace for IDs, commands and paths. The spacing scale starts at 4 px at the default root size. Use the small radius on controls and the panel radius on cards. Honour reduced motion. The CSS sets transition durations to zero.

## Voice

Write in the language of the work. “Marked task done” confirms an action. “Choose a project first” gives the reader a next step. Preserve record IDs in diagnostic output. Keep celebrations, metaphors and unexplained severity colours out of operational messages.

[Vector and raster artwork](../assets/brand/) · [CSS tokens](../assets/brand/tokens.css) · [JSON tokens](../assets/brand/tokens.json)
