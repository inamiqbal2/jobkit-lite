# jobkit lite (first public test version)

A version of jobkit for people with no AI experience and no Claude subscription: a web page that runs in the
person's own browser, free for the person and free to host. This folder is being built in stages. **Today there is
the daily index job and a page: setup, skips with reasons, a ranked list, a tracker, and a resume builder.**

The page: **https://inamiqbal2.github.io/jobkit-lite/** (first put online 2026-12-07). Before that day it had only
been run on the developer's own computer, with fabricated example users. No real job seeker has tested it yet.

## The page (`site/`)

Open it locally: `python3 lite/dev_server.py --index lite/out/index` and go to the address it prints.

1. **Your resume.** A Word file, a PDF, or pasted text. The page reads it in the browser and splits it into lines.
   A PDF breaks long lines where they wrap; the page tries to rejoin them and asks the person to check.
2. **Your answers.** Where the person can work, years of experience, degree, and which rules to switch on. Every
   rule is off until the person switches it on. The page does not decide these.
3. **Your skills.** Words from the resume, and words that nearby postings use, to mark as hands-on / used / never.
4. **Ten postings.** Ten real postings, picked to differ from each other, to answer yes or no.
5. **Your list.** Every posting that was not skipped, best match first, each with plain reasons. No cut-off. A
   second tab shows the skipped postings with the rule that skipped each one (the first 200, and a search box
   for the rest). After further yes/no answers the page offers a "Re-sort my list" button.

**Your tracker** (always open, also when the list cannot be loaded): "I applied to this" on any posting, or a job
added by hand. Each entry has a status (applied, interview, offer, rejected, withdrawn), a date and notes, and keeps
its own copy of the title and link, so it stays readable after the posting leaves the daily list. It is stored in
the browser only. "Save a backup file" writes it to a file; "Bring back a backup file" merges a backup in and never
removes an entry (where both hold the same job, the more recently changed one is kept). "Save as a spreadsheet
file" writes a CSV. A job in the tracker counts as a yes when the list is sorted, unless the person answered no.

**Resume builder** ("Make a resume for this" on any posting, or a general one). The person ticks which of their own
resume lines go in; the page writes a Word file in the browser. **The honesty gate** (`site/docx.js`): every line in
the file must be, character for character, a line of the person's own resume as they confirmed it in step 1. The
page does not reword, shorten, join or add lines; there is no AI rewriting. The gate is checked twice - on the lines
before the file is made, and on the text read back out of the finished file - and when it fails no file is made.
There is no switch that turns it off. Lines "close to this posting" are marked as a hint, never ticked or unticked
for the person. The layout is plain (name line, bold headings, text or bullet points); it changes looks, never words.

The page also says, before anything is entered, **what the list holds and what it does not**: each group of
employers with its posting count (counted from the index), and the fields with little or nothing. v1 keeps the
boards it has; a nurse or a field biologist is told plainly that this list will not find them much.

How the order is made (`site/core.js`, the same file the tests and the measurement run):
- **resume**: the small model reads the whole resume in the browser; each posting's ready-made vector is compared with it.
- **skills**: postings that mention a hands-on or used skill move up, a never skill moves them down. Rare skills count more.
- **answers**: postings like the ones answered yes move up; like the ones answered no, down a little (a no counts a quarter of a yes).

What stays in the browser: the resume lines, answers, skill tags, yes/no answers and the tracker (browser storage; "Erase
everything I entered" removes them). What the page downloads: the shared index (about 19 MB, the same for
everybody), the small model (about 34 MB, once) from huggingface.co and its download servers (hf.co), and three
open libraries from cdn.jsdelivr.net (Word reader, PDF reader, model runner, each at one exact version; the model
at one exact revision). Those hosts see that a browser asked for the files, as any website host does; they are
sent nothing the person entered.

### Measured (2026-12-07, one laptop, labels made by a separate automated reader - not by people)

On the three fabricated example users of full jobkit (`lite/eval/`, `node lite/eval/rank_eval.mjs score`):
- **Taylor (power-systems engineer):** 9 of 181 labelled postings were a yes. Chance that a yes is ranked above a no
  (0.5 = coin flip): resume alone 0.67, resume + skills 0.83, after the ten answers 0.89. Yes postings in the top 20:
  3 before the ten answers, 5 after. Nine yes postings is a small number; these figures are rough.
- **Jordan (ICU nurse) and Marina (reef biologist):** no labelled posting was a yes (0 of 157 and 0 of 190). The
  boards this index reads carry almost no nursing or field-biology jobs. The page has nothing to rank for them.
- Not measured: real people, any field besides these three, how the list changes after many more answers.

## The daily index job (`indexer/`)

Once a day a scheduled job reads employer job boards and builds one shared index, so a person opening the page
never waits for a crawl.

- **Which boards:** the Greenhouse, Lever, Ashby, Workable and SmartRecruiters boards listed in jobkit's own
  pack files (`system/engine/registries/packs/`). Official employer board links only.
- **Not read:** Workday sites, the other large applicant systems (Oracle, iCIMS, SAP, Phenom, ADP, Eightfold),
  government and keyword feeds, and aggregators. Full jobkit searches those with each person's own terms; a
  shared index has no person. Many large employers are therefore missing from the lite index.
- **What the index holds, per posting:** title, location, official link, date, the board it came from, one
  384-number vector, which entries of a shared word list occur in it (a set: no order, no counts), and a few facts
  read by pattern rules (lowest and highest years of experience named, lowest degree named, whether it accepts
  equivalent experience in place of a degree, and whether it mentions a clearance, U.S. citizenship or export
  rules, or no visa sponsorship). **The posting text is not stored.** The
  job reads it to make these, then drops it. The pattern rules miss things and misread things; the page says so.
- **The vector** comes from a small open model (`Xenova/bge-small-en-v1.5`, quantized). A posting is longer than
  the model's window, so up to four windows (about 2,000 tokens) are read and averaged. Text beyond that is not
  read by the model.
- **Only new or changed postings are embedded** on each run; the rest keep yesterday's vector.
- **A run that looks broken** (fewer than half the boards answer, or the posting count halves) stops and leaves
  the previous index as it was.

Run it locally:

    python3 -m venv lite/.venv && lite/.venv/bin/pip install -r lite/indexer/requirements.txt
    lite/.venv/bin/python lite/tests/test_indexer.py            # offline tests of the index job
    node --test lite/tests/test_core.mjs lite/tests/test_docx.mjs   # offline tests of the page's logic and the resume gate
    lite/.venv/bin/python lite/indexer/build_index.py           # writes lite/out/index/ (not committed)
    lite/.venv/bin/python lite/indexer/build_index.py --limit-boards 8 --out lite/out/try   # a one-minute try

Files written to `lite/out/index/`: `manifest.json` (when, which model, postings per board, boards that did not
answer), `postings.json`, `vectors.bin` (int8, same order as postings), `vocab.json` and `words.bin` (the word list and
each posting's word set), `state.json` (fingerprints for the next
run; the page never loads it).

`ci/github-daily-index.yml` is the scheduled job for GitHub Actions. It was first started on GitHub on 2026-12-07;
whether it runs cleanly day after day there is not known yet.

**The lite page gets a repository of its own.** The job publishes the whole Pages site of the repository it runs
in, and the jobkit repository's Pages site is the jobkit download page. `python3 lite/make_repo.py --out FOLDER`
puts that repository together: the files of `lite/`, the board lists, and the job copied to
`.github/workflows/daily-index.yml`. The script only copies files; it does not publish. In the lite repository
this README is the front page, and the paths in it are the same.

## Not verified yet

- Before 2026-12-07 the job had only been run on a laptop. Whether the boards answer GitHub's machine the same
  way every day, and whether the job keeps running for many days in a row, is not measured yet.
- Whether the list is good for a real person has not been tested (see "Measured" above for what was).
- The page has been opened in one browser on one laptop. Other browsers, phones and slow connections are not tested.
- Real-world resumes (two columns, tables, scans) are not tested; only three tidy example files were.
