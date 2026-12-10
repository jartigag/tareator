# Project instructions

## Repository overview

- `tareator` is a small, dependency-light Python CLI for maintaining Markdown task lists and a CSV action register.
- The package entry point is `tareator/__main__.py`; `tareator/tasks_utils.py` manages task-list parsing and rewriting, `tareator/commands.py` handles interactive commands, and `tareator/timetracker.py` converts/registers committed intervals.
- `install.sh` installs a wrapper as `/usr/bin/tareator`.
- `md2todotxt` is a standalone Python command that converts Markdown task syntax and todo.txt format through standard input/output.
- `visualization/` contains optional local visualization scripts and static assets.

## Working conventions

- Prefer small, backward-compatible changes and preserve the existing interactive, terminal-first behavior.
- Keep user-facing text in the existing Spanish style unless the task explicitly requests otherwise.
- Avoid adding packaging or dependencies when the standard library and existing optional tools are sufficient.
- Preserve support for both task syntaxes: `[x]`/`[/]`/`[ ]` and `- [x]`/`- [/]`/`- [ ]`.
- Preserve the CSV register format: ISO timestamp in the first column and action text in the second.
- Preserve in-place task-file updates and symbolic-link behavior; task rewrites use temporary files and shell utilities intentionally.
- Do not change commit/publish behavior silently: `shptime` and `sh commit.tmp` are external side effects and should be guarded or made configurable when relevant.
- Keep shell-dependent commands (`editor`, `perl`, `cat`, `rm`, `clear`, `sh`) documented as assumptions of this Unix-style CLI.

## File organization

- Put CLI orchestration and argument handling in `tareator/__main__.py`.
- Put task parsing, rendering, adding, and status changes in `tareator/tasks_utils.py`.
- Put slash-command dispatch in `tareator/commands.py`.
- Put interval calculation and time-tracker publishing in `tareator/timetracker.py`.
- Keep `md2todotxt` compatible with piped input and the existing `--dataview` and `--to-md` modes.
- Keep generated files (`register*.csv`, `commit.tmp`, `*.tmp`, `__pycache__`, and `.pytest_cache`) out of source-control changes.

## Validation

- There is no current dependency manifest or tracked test suite. Use the smallest relevant check:
  - `python3 -m compileall tareator md2todotxt visualization/visualize_cal.py`
  - `python3 -m tareator README.md --silent`
- For task-format changes, test both Markdown checkbox styles and add focused automated tests under `tests/` when practical.
- For `md2todotxt`, verify each affected conversion through pipes, for example:
  - `printf '%s\n' '- [x] Example #tag' | python3 md2todotxt`
  - `printf '%s\n' 'x Example +tag' | python3 md2todotxt --to-md`
- Smoke-test interactive changes without the real publisher; use `python3 -m tareator <tasks-file> register2echo --silent` when the implementation supports that flow.
- Do not run `/commit` or otherwise execute `commit.tmp` during validation unless explicitly intended; prefer read-only or `register2echo` paths.
