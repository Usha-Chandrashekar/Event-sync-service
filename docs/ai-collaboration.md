# AI collaboration log

The assignment encourages AI assistance and asks for transparency about it. This
records how the design was actually produced, including the parts that were
wrong first.

I used Claude as a design partner rather than a code generator. The workflow was
a structured brainstorm — classify the problem, explore approaches, converge on a
design, then implement — and the majority of the value came before any code
existed. Two of the most important decisions in the final system are corrections
to designs that looked reasonable and were not.

---

## Phase 1 — Reading the data before designing anything

The first useful step was an exhaustive audit of both files rather than a
skim. That produced a table of every planted ambiguity, which then drove every
subsequent design decision:

- No shared identifier between sources
- `CAL-A4` is the only `Z`-suffixed timestamp; everything else is naive
- `CRM-1008` has a malformed date, `"03-15/2025"`
- `CAL-A11` has a timestamp missing seconds, plus empty attendees and null
  location/description
- `CAL-A16` has an obfuscated email, `raj.patel[at]atlasvc.com`
- `CRM-1007` has a null `meeting_time`; four CRM records have a null `client_name`
- `CAL-A5` / `CAL-A6` are the intra-source near-duplicate
- `CAL-A3` / `CAL-A18` are a recurring series that must *not* be deduplicated
- `CRM-1002` / `CAL-A2` disagree on modality; `CRM-1009` / `CAL-A10` on status
- `CRM-1016` / `CAL-A17` are two hours apart with otherwise identical signals
- The two sources use different status vocabularies entirely

Finding these first mattered because several of them invalidate designs that look
fine in the abstract. The recurring series in particular kills any dedupe keyed
on title plus time-of-day, and it is invisible unless you actually read the file.

---

## Phase 2 — Testing the scoring model against real records

An early proposal used flat additive weights with a 0.75 threshold:

```
same/similar client       +0.40
time within 15 minutes    +0.30
attendee overlap          +0.20
similar title             +0.10
```

Running that by hand against the actual records showed it missing **6 of 17 true
pairs**. Two distinct root causes:

1. **Flat summation punishes absent signals as if they were disagreeing
   signals.** CRM-1007 has no meeting time. Nothing contradicts — the data is
   simply missing — but a flat sum charges it 0.30 anyway.
2. **Four CRM records have a null `client_name`.** The heaviest signal is
   permanently unavailable for the internal meetings, capping them at 0.60
   against a 0.75 threshold — structurally unreachable.

This produced the null-aware denominator, graded time decay instead of a binary
window, `owner` as its own signal, and initialism-aware title matching. Checking
the model against real rows rather than reasoning about it abstractly was what
surfaced all four.

---

## Phase 3 — Two corrections that changed the design

### Correction 1: participant emails were being synthesized

An intermediate design proposed deriving CRM attendee emails from names and
company names, so both sides could be compared as clean address sets.

This directly contradicted the project's own governing principle — *never let
normalization increase epistemic certainty* — by presenting inference as
observation. It was also, on inspection, impossible: the domain abbreviations are
arbitrary (`Pinnacle Group` → `pinnaclegp.com`, `Atlas Ventures` → `atlasvc.com`,
`Crestview Holdings` → `crestviewhold.com`). No rule recovers `gp`, `vc` or
`hold` from a company name; synthesis would have invented addresses and got them
wrong.

The fix was a heterogeneous `ParticipantIdentity` where each source contributes
only what it holds, with comparison running in the safe direction only — an email
reduces to name tokens, a name never expands to an email. It added a corollary to
the governing principle:

> Derived evidence may support comparison, but must never be represented as
> source-observed data.

It also forced a second change: without synthesized emails the CRM contributes
far fewer participants, so Jaccard would have scored internal meetings at 0.25.
That is where the overlap coefficient came from, along with the asymmetric detail
string that stops `1.00` from reading as set equality.

There is now a test — `never puts an email on a CRM participant` — that fails if
anyone reintroduces synthesis.

### Correction 2: the timezone assumption was hiding a real discrepancy

The design initially assumed naive timestamps were UTC−5 and predicted that
CRM-1004 and CAL-A4 would match exactly.

US daylight saving time began 2025-03-09. March 13 is EDT (UTC−4), so CAL-A4's
`19:00Z` is **15:00 local**, not 14:00 — 60 minutes from CRM-1004's stated time.
The fixed-offset assumption had been quietly manufacturing an agreement the data
does not support.

The expected output was changed rather than the timezone logic:

> The tempting implementation — naive timestamp → fixed UTC−5 — makes the records
> agree. The declared semantic assumption — naive timestamp → America/New_York —
> observes daylight saving time correctly and exposes an hour of disagreement.

This is the cleanest illustration of the governing principle in the whole
submission, and it only appeared because the timezone rule was made explicit
instead of being left to `new Date()`. The `TZ=Asia/Kolkata npm test` check
exists to keep it that way.

---

## Phase 4 — Design decisions that survived review

Several ideas were pressure-tested and kept:

- **`confidence` and `coverage` as separate published numbers.** Confidence alone
  is misleading: `1.00` can mean "five signals agreed" or "the one signal I had
  agreed". Suppressing coverage would make the API contract overstate what the
  engine knows.
- **`needs_review` as a domain state, not a UI threshold.** Reconciliation is a
  backend decision; pushing the threshold to clients means every client
  reinvents the semantics.
- **Hard ambiguity rules independent of aggregate score**, split conceptually
  from evidence-sufficiency rules — *does something disagree* is a different
  question from *do I know enough*.
- **Detection separated from destruction** for duplicates, with alternatives that
  survive 1:1 assignment as references rather than assignments.
- **Modality reconciled per source** rather than derived once globally.
- **`null` as enrichment**, not contradiction.
- **CRM notes and calendar descriptions never reconciled** — similar shape,
  different semantics.

---

## Phase 5 — What implementation changed

Three things only became visible once the engine ran on real data:

1. **The `client` signal had to key on the named counterparty.** CRM-1017's
   `client_name` is the sentinel `"Multiple"`, repaired to null, leaving
   `client_company: "Fund VII Investors"` — a group descriptor, not a person.
   Scoring the company against an attendee list produced 0 and broke the pairing
   with CAL-A20. The correct reading is that the CRM *declined to name* a
   counterparty: absent evidence, so the signal is not applicable.

2. **The `owner` signal had to become three-way.** Comparing `relationship_owner`
   against `organizer` treats "somebody else sent the invite" as evidence against
   identity. CAL-A14 is organized by Priya Sharma while Sarah Chen, the
   relationship owner, attends — the record's own description says *"Priya
   coordinating logistics"*. Organized-by-owner, attended-by-owner and
   absent-entirely are now distinct.

3. **Conflict noise was worse than predicted.** A first run produced 13
   conflicts, of which 10 were noise: seven reworded titles and three
   status-vocabulary mismatches. Titles are human-authored labels rather than
   operational facts, and the two systems track different status axes — the CRM
   tracks lifecycle, the calendar tracks invitation state, so `completed` against
   `confirmed` is not a disagreement. Excluding titles from conflict-bearing
   fields and classifying status compatibility explicitly brought it to 3
   conflicts, all real.

None of these were threshold tuning. Each was a modelling error found by running
the code and reading the output.

---

## What I would do differently

The most valuable single practice was **auditing the data before designing**, and
the second was **checking the scoring model against real rows by hand** rather
than trusting that it looked reasonable. Both corrections in Phase 3 came from
that discipline; the Phase 5 fixes came from the same discipline applied to
output instead of input.

The main risk in a design process this thorough is over-building — producing a
framework larger than the problem. The final architecture guardrail was explicit
about it: every abstraction in this codebase exists to serve a specific planted
ambiguity in this dataset, and none should acquire generality it does not need.
