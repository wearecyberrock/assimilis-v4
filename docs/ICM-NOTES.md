# ICM notes: what the sources say, and what they don't

Written before any ICM-related design change. Every point names where it came from. **Confirmed** means I read it in
the source named. **Unverified** means I could not read the source, or it is my inference. Nothing here is from memory.

Paths starting `donor:` are in `/home/user/donor/a3` (the Elevedenbot `assimilis-3` worktree, read-only, never modified).
`SKILL` = `donor:hermes-agent/skills/autonomous-ai-agents/icm-architect/SKILL.md`.
`CORE` = `donor:hermes-agent/skills/autonomous-ai-agents/icm-architect/references/core.md`.

## 1. What I could and could not reach

| Source | Result |
|---|---|
| Donor `SKILL.md`, `references/core.md`, `references/forms.md`, `assets/templates/*` | Read in full where cited. |
| Donor `docs/DELEGATION-AGENT-OS.md`, `server/api/delegation_board.py`, `server/api/icm_workbench.py`, `server/packs/client-delivery/`, `OPINION.md`, `AGENTS.md`, `docs/ASSIMILIS-V4-PLAN.md` | Read. Exception: `icm_workbench.py` (919 lines) I read at lines 1–140 and 625–650 only; the scaffold lines (317–357) cited below come from a `grep -n` of its text, not a full read. |
| https://www.youtube.com/@JEVanClief | A plain page fetch returned only a JavaScript shell. **Read instead through `yt-dlp`** (the route Agent-Reach uses): the channel's video list, and English auto-captions for 11 videos (section 2b). Three more were refused by YouTube ("confirm you're not a bot") and are **not read**: "Your Opinion Is the Next Programming Language", "The Ladder That Explains Every AI Failure", "The Real Skill in AI: Knowing What Not to Automate". |
| arXiv 2603.16021 (the ICM paper), `RinDig/Interpretable-Context-Methodology`, `RinDig/icm-architect` | **Not read.** The fetch was started and interrupted before it returned. Everything about the paper below is second-hand from the donor skill. |
| Agentsar `business/FOUNDATION.md` | **Not in the donor.** It is cited (donor `OPINION.md:4`, `docs/WINDOWS-DESKTOP-FIX-PLAN.md:5`) but lives in another repo, `wearecyberrock/agentsar`, which I have not read. |
| "agentsar" hits in donor CSS/JS/tests | Colour comments and one pack name. No Agentsar documentation beyond the client-delivery pack. |

## 2. The ICM method (confirmed, as described by the donor's copy of the skill)

Author and licence: Jake Van Clief, MIT (`SKILL:5`, `donor:.../icm-architect/LICENSE:1-3`). The method is named
"Interpretable Context Methodology (Van Clief & McDermott, arXiv:2603.16021, MIT-licensed)" and "runs in any agent or
model that can read files" (`SKILL:24`).

**Core idea.** "One agent, reading the right files at the right moment, replaces a multi-agent framework: numbered
folders carry sequencing, hierarchy carries context scoping, plain markdown files carry state. A person can open any
folder and see what state the system is in, because state is just files." (`SKILL:22`)

**The real folder structure** (not `ROLE.md`/`RULES.md`/`tools.json`). The pipeline form is
(`donor:.../references/forms.md:11-22`):

```
workspace/
  AGENTS.md          identity + routing table (entry file, under ~60 lines, `SKILL:31`)
  CONTEXT.md         the pipeline in one screen
  stages/01_x/ {CONTEXT.md, references/, output/}   one folder per step, numbered
  _shared/           factory: voice, rules, schemas (stable across runs)
  _templates/  _tools/  setup/questionnaire.md
```

**The ten invariants** (`SKILL:30-39`): one folder one job; small stable entry file (`AGENTS.md`); numbering encodes
order; every working folder has a `CONTEXT.md` contract (inputs, process, outputs, check); factory vs product kept apart
(reference constrains, inputs are worked on); every step ends at a check; load only what the step needs; plain
text/markdown/frontmatter with links; status lives on disk; instantiate by copying a template.

**Five context layers** (`CORE:9-15`): L0 `AGENTS.md` "where am I" (300–800 tokens); L1 root `CONTEXT.md` "where do I
go" (200–500); L2 stage `CONTEXT.md` "what do I do", described as "the control point" (200–500); L3 `references/` and
`_shared/` "what rules apply" (500–2k); L4 `output/` and run artifacts "what am I working with". L2's Inputs list "makes
context selection explicit, editable, and auditable instead of left to agent judgment" (`CORE:18`).

**Stage contract format** (`CORE:24-50`, template `donor:.../assets/templates/stage-CONTEXT.md`): one-line job; `## Inputs`
split into Working (this run) and Reference (every run) with exact paths, plus a "Do NOT load" line; numbered
`## Process` whose first step is "if an input is missing or empty, stop and say which"; `## Outputs`; exactly one
`## Check`.

**Checks.** "Nothing moves on until it passes the check its stage names: a person, a script, or a small model. A check
that isn't a person writes `check.md` beside the output, first line `pass` or `fail: <why>`; a fail stops the run there.
The stop is the point: a wrong turn caught here is not amplified downstream." (`SKILL:35`)

**Context budget.** A step's full context should stay under about 8,000 tokens; a monolithic everything-prompt for the
same pipeline "typically runs 30k–50k tokens". "ICM never loads those tokens rather than compressing them later."
(`SKILL:36`, `CORE:72`)

**Where humans edit.** "Expect a U-curve of human editing: heavy at the first stage (direction-setting), light in the
middle, heavy at the last." Surface the judgment call as an editable file before the expensive downstream work
(`donor:.../references/forms.md:28,31`).

**Where ICM loses** (`SKILL:126`): "Real-time multi-agent collaboration, high-concurrency multi-user serving, and
automated mid-pipeline branching genuinely need framework code. ICM is for sequential, checked, repeatable work."

**Guardrails** (`SKILL:124-125`): don't over-structure; climb from chat, to a saved prompt or skill, to folders and one
agent only when the lower rung repeats; "fold a stage nobody edits, script a check that never fails, and split a
contract that keeps growing". Scaffold the smallest structure: "Three real stages beat seven imagined ones" (`SKILL:80`).

**Building one**: extract the structure from dialogue about the repeating unit of work, where the person stops to check,
what stays the same each run vs what is new (`SKILL:60-68`); validate with a "walk test" as a cold agent
(`SKILL:107-120`). Five forms: pipeline, record library, knowledge bundle, context map, system map (`SKILL:72-78`).

## 2b. What he says in his videos (confirmed from the captions)

Captions are YouTube's automatic English captions, so wording is close but not exact. Quotes below are from them.

- **The core claim.** Agents built on the same model and harness "are just system prompts trapped inside code". Instead,
  "take one good model with one good harness and point it at a folder structure that has all of those judgments, those
  prompts, those contexts inside of it." Any AI that can read files can then run it, with no code changes. — *ICM
  Explained (Folders Over Agents) in Five Minutes*, https://www.youtube.com/watch?v=dZ8P7zevuGw
- **The five pieces every workspace has** — *Isn't an AI Workspace Just a Folder Structure?*,
  https://www.youtube.com/watch?v=n1qE6NU7K_4 :
  1. **The map**: `CLAUDE.md` / `AGENTS.md` at the top, read first; "the structure is the documentation"; a table that
     routes "by what just happened". The two files differ by one line.
  2. **One folder per stage**, each with a short `context.md` on four headings: **input, do, output, human check**. A new
     session "starts as a copy of a template session"; one small script makes the copy.
  3. **The human check**: the pipeline stops and "waits for a person" where errors are cheapest to fix (his example: the
     transcript, where names are misheard and private things show up first).
  4. **The system folder**: everything that never changes between runs (templates, `voice.md`). The judgment is "plain
     words in markdown".
  5. **Small scripts** for anything "with one right answer" (his `audit.sh` flags banned phrasing; the person decides).
- **Corrections change the file.** "When you catch yourself fixing the same thing twice, change the file that caused it,
  and every run after picks it up." (same video)
- **Builder plus reviewer, one folder each.** "A batch of 18 shorts got built overnight. One builder per short plus a
  reviewer", each told "you own only this one video's folder". (same video)
- **Its limits.** "If lots of people hit the same steps at the same time, or the work needs AIs talking back and forth in
  real time, you want real infrastructure behind it. And that's the layer we've been building." (same video)
- **Test it cold**: "open a brand new chat with no memory, pointed at the folder, and ask it where things go". (same video)
- **Three layers**: the map that always loads ("the floor plan"), the per-folder context, and the workspace itself; the
  layers let you edit every part and still automate the whole. — *Stop Building AI Agents. Use This Folder System
  Instead.*, https://www.youtube.com/watch?v=MkN-ss2Nl10
- **The ladder he teaches**: layer one is chatting and pasting; layer two is saved prompt chains and skills; layer three
  links skills, prompts and models into workflows; then agents. — *You're Automating The Wrong Layer*,
  https://www.youtube.com/watch?v=956DPSPX4wg
- **Opinions are the program.** "The future of programming is programming opinions"; "every line of code is a decision";
  he records design calls, then has the AI pull "the architectural design choices" from the transcript. "The software is
  just a deployed folder." — *The Future of Programming Is Programming Opinions. Here's How I Do It With AI*,
  https://www.youtube.com/watch?v=YETgVWRHilw

**Business ideas and how he turns them into running systems:**
- One folder with one record per client, brand, knowledge and jobs folders replaced "hundreds of agentic workflows";
  "people are charging thousands, if not hundreds of thousands of dollars for a context layer like this"; one cohort
  "earned me $753,000 in 3 months". — *Stop Building AI Agents. One Folder Helped Me Make $753,000 in 3 Months*,
  https://www.youtube.com/watch?v=KLRIjQHptxo (the figure is his own claim; **unverified**).
- "People generally will pay for three things: speed, removal of friction, or fear." — *People Pay for Three Things:
  Speed, Friction, Fear*, https://www.youtube.com/watch?v=mckpdddy954
- The product layer is deployment: upload a folder (a zip) so "thousands of people could access it", plus a marketplace.
  — *Your AI Folder Works on Your Computer. How Do You Give It to 1,000 People?*, https://www.youtube.com/watch?v=FYLbILHbJgI
  and *How Do You Share Your AI Folder With Your Whole Team? EdubaWare Is Live*, https://www.youtube.com/watch?v=CKlWmLQtst0
  (EdubaWare opened to the public on December 10, per the second video).

Read but not used above: *Do You Actually Need AI Agents?* (m7en7ugujlI) and *What Do We Build Now That AI Can Do the
Work?* (H2bYz5kIYk4); they restate the same points.

## 3. How Assimilis V3 used ICM (confirmed, donor)

- Each Delegation Board card is an ICM workspace: `AGENTS.md`, `CONTEXT.md`, `status.md` (first line `done`, `in
  progress` or `blocked: <why>`), `rounds/round-NN.md`, `output/` (`donor:docs/DELEGATION-AGENT-OS.md:72-90`;
  `donor:server/api/delegation_board.py:98-115`).
- **`OPINION.md` and `status.md` are Assimilis additions, not part of the skill's folder structure.** The ICM
  workbench scaffolds `AGENTS.md`, `CONTEXT.md`, `OPINION.md` ("taste, standards, non-negotiables"), `status.md`
  (`donor:server/api/icm_workbench.py:317-357`), and injects them into every agent with character caps 1200/1000/800/500
  (`icm_workbench.py:635`). The cold-start rule is "read `AGENTS.md` → `CONTEXT.md` → `OPINION.md` → `status.md`, then
  enter only the active stage folder" (`icm_workbench.py:320`).
- Goal mode: a goal card runs round after round until the agent ends with `GOAL MET`, at most 5 rounds
  (`delegation_board.py:29-34`, `donor:docs/DELEGATION-AGENT-OS.md:63-67`). Two tasks run in parallel (`MAX_PARALLEL = 2`).
- The V3 office shows subagents as satellites of the parent agent, with a spawn beam between parent and child; a step
  carries `parent_step`, `parent_agent`, `subagent`, `depth` (`donor:docs/DELEGATION-AGENT-OS.md:25-36`).
- The one worked ICM pipeline is Agentsar's client delivery: six stages `01_intake` … `06_support`, each ending at a
  check (`donor:server/packs/client-delivery/CONTEXT.md:5-12`). Its build stage is checked by a script that writes
  `output/check.md` (`.../_templates/client/04_build/CONTEXT.md:26`). Source recorded as `wearecyberrock/agentsar
  business/client-delivery @ ccd1413` (`.../pack.json`).
- The owner's stated taste: "Folders beat agents." · "Software is packaged opinion." · "Sell the tool, not the agent."
  (`donor:OPINION.md:3`), attributed to Agentsar's `FOUNDATION.md` (`OPINION.md:4`). I have not read `FOUNDATION.md`, so
  the attribution is **unverified**.

## 4. Not found / unverified

- The three videos YouTube refused (section 1): **not read**.
- **The paper's own claims, evaluation, and limits: unverified.** Only the donor skill's paraphrase is confirmed.
- **Whether `OPINION.md`, `RULES.md`, `ROLE.md` or `tools.json` appear in his method: not found.** In the sources I
  read, the entry file is `AGENTS.md`, contracts are `CONTEXT.md`, reference material lives in `_shared/` and
  `references/`. `OPINION.md` is an Assimilis file (above).
- "Different model verifies the worker": **not stated.** ICM says the check may be "a person, a script, or a small model"
  (`SKILL:35`) and he runs "one builder plus a reviewer" (n1qE6NU7K_4). Making the reviewer a different model is my choice.
- Learning routing from pass rate, cost and speed; run-tree nodes with tokens and cost; job budgets: **not in ICM
  sources.** Budgets and loop stops exist partly in V3 as `MAX_ROUNDS`/`MAX_PARALLEL` only (`delegation_board.py:29-31`).

## 5. The design Assimilis V4 takes from this (my inference, built on the sources above)

**Folders hold the judgment; Assimilis is the infrastructure layer he says ICM needs.** He names the limits himself:
concurrency, real-time agent talk, deployment. Those are code. Everything else stays in files a person can open.

| His piece | In Assimilis V4 |
|---|---|
| The map | `roles/<role>/AGENTS.md` (identity + route by what just happened), `CLAUDE.md` = `@AGENTS.md` |
| One folder per stage, four headings | `roles/<role>/stages/NN_name/CONTEXT.md` with `## Input`, `## Do`, `## Output`, `## Check` |
| A run starts as a copy of a template | a job copies the role into `data/jobs/<job>/`; `status.md` first line is the state |
| The check | each stage writes `check.md` (`pass` or `fail: <why>`); a fail stops the job. A script check runs the script; otherwise a reviewer **on a different provider** reads the output against the contract |
| The system folder | `roles/<role>/_system/` (`voice.md`, `rules.md`, `tools.json`) |
| Small scripts | `roles/<role>/_scripts/`; a Check line that names a script runs it |
| "Fix it twice, change the file" | a correction becomes a rule tied to its job and step; the same correction twice is written into that role's `_system/rules.md` |
| Builder + reviewer, own folder each | the run tree: job → stage → worker / reviewer / subagent nodes, each with account, tokens, cost, tool calls, output and verdict |
| (beyond ICM) | routing learns pass rate, cost and speed per task (role/stage); every job has a budget and stops on loops or overspend |

## 6. Earlier reading of the brief (kept for the record)

1. **The brief's `roles/<role>/{ROLE.md, OPINION.md, RULES.md, tools.json}` is not the ICM structure.** It is a sensible
   Assimilis layout and is what Phase 1 built, but it should not be called "the real ICM structure". The sources support:
   an `AGENTS.md` entry, a `CONTEXT.md` contract per stage, `_shared/` factory files, `output/` products, and `check.md`
   verdicts. Keep `OPINION.md` and `status.md` as named Assimilis additions.
2. **Where ICM and the brief agree:** folders carry state; load only what the step needs (maps to the TPU prompt-slimming
   idea); every step ends at a check, and a fail stops the run (maps to verification and loop/budget stops).
3. **Where the brief goes beyond ICM** (so it must be justified on its own, not by citing ICM): the live run tree,
   cross-model verification, run-and-step-tied rules, and routing that learns.
4. **ICM's own limits matter here** (`SKILL:126`): it is for sequential, checked work. Parallel worker fan-out and live
   multi-agent runs are where Assimilis needs real code, not folders.
