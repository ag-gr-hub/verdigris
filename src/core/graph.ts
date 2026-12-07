// Terms that link findings across projects in the graph.

export const GRAPH_MAX_NODES = 2000;
export const GRAPH_MAX_TERMS = 60;

// Words too common to link findings meaningfully. Terms are 4+ characters,
// so shorter words need not be listed.
export const GRAPH_STOP_WORDS = new Set(`
  able about above across actually after again against ahead almost alone along already also
  although always among another anyone anything anyway anywhere around aside away back based
  basically became because become becomes been before behind being below best better between
  beyond both bring brings came cannot case cases certain certainly change changed changes clear
  clearly come comes coming could currently daily does doing done down during each easily easy
  either else elsewhere enough entire especially even ever every everyone everything exactly
  example except fact fairly falls far fast feel few fine first fixed followed following follows
  found from full fully further gave gets getting give given gives giving goes going gone good
  great half happen happens hard have having here however huge idea ideas instead into itself just
  keep keeps kept kind know known large last later least less like likely little long longer look
  looks lots made main mainly make makes making many maybe mean means might more most mostly much
  must near nearly need needed needs never next nice none normally note noted nothing often okay
  once only onto other others otherwise ours over overall part perhaps place point possible
  pretty probably proper properly quite rather real really right same seem seems seen sense
  several should show shows side simple simply since small some someone something sometimes
  somewhere soon sort still such sure take taken takes than that their them then there therefore
  these they thing things think this those though thought through thus time times together took
  toward towards tried tries truly turn turns twice under unless until upon used useful uses
  using usual usually various very want wants well went were what whatever when whenever where
  whether which while whole whom whose wide will wish with within without work works would wrong
  year years your yours
`.trim().split(/\s+/));

export function graphTerms(text: string): Set<string> {
  const out = new Set<string>();
  for (const [w] of text.toLowerCase().matchAll(/[\p{L}\p{N}_]{4,}/gu)) {
    if (/^[\p{N}_]+$/u.test(w) || GRAPH_STOP_WORDS.has(w)) continue;
    out.add(w);
  }
  return out;
}
