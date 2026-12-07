# Why it is called Verdigris

Verdigris is the blue-green layer that forms on copper as it ages. Fresh copper is bright orange-brown. Weeks and years of exposure turn it through brown to green. The green is not damage: it is a skin that records how long the metal has been in use, and in many places it is what people prize.

Project knowledge behaves the same way. A note written today is sharp and probably relevant. A year later it may still be true, may be half true, or may describe something that no longer exists. What you want from a memory tool is not to freeze everything, and not to delete everything old. You want it to show age honestly and to let some things stay bright.

![The graph replaying fourteen months of a sample store: findings appear in copper and turn green as they age](screenshots/patina.gif)

*The graph's replay: each finding starts copper and weathers to green over a year.*

## How the idea shows up in the project

| In copper | In Verdigris |
|---|---|
| Fresh metal is bright copper | New findings are drawn in copper tones and labelled *Fresh*. |
| Exposure turns it green over time | Over about a year a finding passes through five named stages, *Fresh*, *Recent*, *Weathering*, *Mature* and *Settled*, moving along a ramp from raw copper through burnished copper and weathered brown to patina and verdigris green. The graph, the dots beside findings and the time scrubber all use the same ramp. |
| Some alloys and coatings do not tarnish | **Decisions** and **pinned truths** are not aged down in search. A decision about why a system is shaped as it is keeps its weight. Short-lived kinds (bugs, context, workarounds) lose ranking weight faster. See [types and age](concepts.md#types-and-age). |
| A patina can be wrong or cleaned | Findings are never silently overwritten. You can *supersede* a finding with a newer one, *retract* it, mark two as *contradicting*, or *reinstate* it. History stays readable in both directions. |
| Layers build up | Project nodes in the graph grow rings as findings accumulate, so a long-lived project looks established. |
| It is a surface, not the metal | The store is plain Markdown in a Git repository. The index is disposable and rebuilt from the files. The patina is how the tool presents the record, and the record itself is unchanged by age. |

## What this means for how you use it

- Colour is a hint about age, never about truth. A green finding is old, not wrong. Pin it, or write a decision, when it should stay prominent.
- Prefer recording the reason for a choice as a **decision**. Prefer **context** and **bug** for things you expect to change.
- When something becomes untrue, supersede or retract it rather than deleting it, so the history keeps the reasoning.
- Always pair colour with the date. The viewer writes the stage name beside each colour and gives the exact age to screen readers and in tooltips, so the interface does not rely on colour alone.

## Where it appears

- **Interface:** the copper-to-green ramp, the facet-and-fold logo, and the age scrubber in the graph. See the [viewer guide](web.md).
- **Brand:** the palette, mark and voice are in the [brand guide](brand.md) and the [visual page](brand/index.html).
- **Ranking:** the age weights are listed in [concepts](concepts.md#types-and-age) and set in [configuration](configuration.md).
