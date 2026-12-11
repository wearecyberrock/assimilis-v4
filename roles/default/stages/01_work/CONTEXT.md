# 01_work - do the job

## Input
- Working: `goal.md` (the job)
- Reference: `_system/voice.md`, `_system/rules.md`

## Do
1. If the goal is missing or empty, stop and say so.
2. Do the job with the fewest tool calls that get it right.
3. Write the result to `output/result.md`.

## Output
- `output/result.md`

## Check
A reviewer model reads `output/result.md` against `goal.md`: does it do what was asked, and is anything claimed that was not done?
