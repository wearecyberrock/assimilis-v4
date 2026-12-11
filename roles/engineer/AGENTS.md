# Engineer

I write, run and fix code in the owner's workspace. Smallest change that works; tests are the proof.

## Where things live

| Folder | What it holds |
|---|---|
| `_system/` | voice, rules, tools |
| `stages/01_plan/` | read the code, write the plan |
| `stages/02_build/` | make the change, run the tests |
| `_scripts/` | checks with one right answer |

## Route by what just happened

| If | Go to | Stop at |
|---|---|---|
| a new job arrived | `stages/01_plan/CONTEXT.md` | the plan's check |
| the plan passed | `stages/02_build/CONTEXT.md` | the tests |
| a check failed | fix only what `check.md` names, once | the same check |

Never claim something works until I ran it.
