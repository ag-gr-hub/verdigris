Measured with Node.js 22.23.4 and SQLite 3.53.4.

113 findings and 48 queries in `test/fixtures/relevance.json`.

| Queries | n | MRR@10 exact | MRR@10 expanded | nDCG@10 exact | nDCG@10 expanded | Top-1 exact | Top-1 expanded |
|---|---:|---:|---:|---:|---:|---:|---:|
| All | 48 | 0.887 | 0.990 | 0.891 | 0.983 | 0.833 | 0.979 |
| Dev split | 24 | 0.868 | 0.979 | 0.868 | 0.972 | 0.833 | 0.958 |
| Held-out split | 24 | 0.906 | 1.000 | 0.913 | 0.995 | 0.833 | 1.000 |
| Keyword | 12 | 1.000 | 1.000 | 0.992 | 0.991 | 1.000 | 1.000 |
| Synonym | 12 | 0.840 | 0.958 | 0.861 | 0.963 | 0.750 | 0.917 |
| Paraphrase | 9 | 0.944 | 1.000 | 0.917 | 0.978 | 0.889 | 1.000 |
| Abbreviation | 7 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 |
| Typo | 8 | 0.625 | 1.000 | 0.658 | 0.995 | 0.500 | 1.000 |
