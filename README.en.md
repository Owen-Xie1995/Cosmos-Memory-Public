# Cosmos Memory

[繁體中文](README.md) · [Try it](#try) · [Watch the demo](#demo) · [Architecture](#architecture) · [Evidence and limits](#limits)

**Bring a project decision into the next conversation, along with its source.**

Starting a new chat often means reconstructing a decision. Why did we choose this plan? Did someone change it later? Cosmos Memory lets you keep selected notes, their sources and the links between revisions on your computer. Open the same project in a new session to check the original wording and see which plan still applies.

**Final source snapshot** · `0.4.0-rc.9` · Build 4209 · Active development and maintenance have ended.

This open-source portfolio includes code, tests, synthetic demos and build notes for readers and developers. RC9 was the last verified candidate. This repository distributes source only. There is no signed or notarized installer, maintenance schedule or planned release.

**Use a new synthetic store for this walkthrough.** [RC9](rc9/) is an archived development snapshot. The earlier public Source Preview remains at the root so existing checkouts keep their store and path safeguards. The two lines diverged. RC9 lacks some of those checks. Keep it separate from personal stores, live clients and untrusted imports. [Scope and known differences](rc9/README.md#english).

<a id="try"></a>
## Try the Skill first

Run this from the source root on an Apple Silicon Mac. The verified setup uses Python 3.12.9 and SQLite with FTS5. The test installs the Skill in a temporary workspace, creates a store, saves a private draft with a source, reads it back and checks project isolation. It cleans up on exit. You need no Desktop app, model or API key.

```sh
python3.12 -I -S -B rc9/scripts/test_source_skill.py
```

Look for `"saved_memories": 1` and `"temporary_home_unchanged": true`. For a longer synthetic trial, follow the [source installation guide](rc9/docs/user/INSTALL_SKILL_FROM_SOURCE.md#english). From the repository root, enter `rc9` and choose separate new paths for the Skill and the test store. The guide also covers removal.

<a id="demo"></a>
## One ticket, two prices

The last conversation was about **Starport Night Sail**. Select the same project, enter that prior topic and ask two questions.

1. **How much is the ticket?** The confirmed note lists $15 for a souvenir photo. Only a draft mentions a $32 fare per person. That verbal quote still needs checking with the ticket office.
2. **What time do we meet?** Open the highlighted sentence to check the current plan, 7 pm at South Pier. The 2D revision view shows the earlier North Pier plan it replaced.

![RC9 recording showing the draft fare, the confirmed meeting time and the two revisions](docs/demo/rc9/night-sail-en.gif)

[繁中實錄](docs/demo/rc9/night-sail-zh.gif) · [Demo sources and scope](docs/demo/rc9/README.md) · [Try a synthetic read, write and export](docs/demo/rc9/README.md#try)

<a id="architecture"></a>
## How it works

**The Skill is the main entry point.** It passes a project and an explicit action to the Python Core. Core reads and writes local SQLite records, preserving the original text, source, type, review status and relationships. You choose which decisions, facts, hypotheses and tasks to save.

| Interface | What you can do |
| --- | --- |
| [Skill and CLI](rc9/skills/cosmos-memory/SKILL.md) | Save a draft, inspect its source, confirm it, link revisions and resume a project read-only in a new conversation. |
| [MCP](rc9/cosmos-memory/adapters/mcp_runtime.py) · optional | Let a local stdio client use the same Core with a specified database and project. |
| [Desktop](rc9/apps/desktop) · optional | Organize records, check drafts, compare versions and manage a local store. |
| [3D memory universe](docs/demo/local12-r2/README.md) · optional | Explore records as stars in Desktop and follow saved links to their sources. Positions are illustrative. Distances do not measure semantic similarity. The linked recording uses an earlier synthetic build. |

To share data between interfaces, explicitly select the same compatible store and project. A new standalone Skill store does not automatically connect to Desktop.

## AI clients and scope of verification

These checks span the history of the project. RC9 cross-interface checks used isolated synthetic stores. They did not repeat every live client setup.

| Client | Verified scope |
| --- | --- |
| Codex | Saved and read back records in a selected project through a native workspace Skill. |
| Claude Desktop | Read stored records and revision links through local stdio MCP. |
| Google Antigravity | Read summary metadata including IDs, sources and draft status through the native Skill. |
| Gemini chat | Self-hosted HTTPS MCP was explored as an advanced option. Remote access to a daily personal store was not verified. No hosted service is provided. |

<a id="limits"></a>
## Evidence and limits

- **Check the source.** Retrieval uses lexical matches, bilingual aliases and saved revision links. It can miss a paraphrase, highlight the wrong subject or find only a related note. On an independent synthetic set, RC9 ranked the intended record first for 80 of 96 answerable questions and highlighted the exact annotated passage for 44. It also highlighted a clue for 17 of 96 questions with no answer. These figures measure synthetic retrieval and passage selection. They do not predict performance on personal data or language model answers.
- **Consider where the text goes.** SQLite files are unencrypted. An AI client may send retrieved content to an external service according to its settings. Exported HTML can contain original text. Inspect it before sharing.
- **Supply the context.** Cosmos Memory does not automatically import every prior conversation, sync platforms in real time or replace a platform’s built-in memory. A saved task is no proof of completion.
- **Platform scope is limited.** The verified source installation targets Apple Silicon macOS. Other platforms and versions have not been fully tested. The [developer build guide](rc9/docs/developer/MACOS_ARM64_BUILD.md#english) documents local builds and dependency checks. Runtime redistribution, production signing and notarization remain unverified.

## Project and licensing

The owner led the original concept, requirements, research direction and acceptance of the results. Codex, Gemini and other AI tools collaborated on implementation, testing, engineering verification and documentation.

Original project code is licensed under [Apache License 2.0](LICENSE). See [NOTICE](NOTICE), [third-party notices](THIRD_PARTY_NOTICES.md) and the [brand policy](BRAND_POLICY.md). The name and marks are managed separately.

[Source inventory](PUBLIC_FILES.txt) · [Source lock](rc9/release/source.macos-arm64.json) · [Dependency lock](rc9/release/dependencies.macos-arm64.json) · [Testing and contributions](CONTRIBUTING.md) · [Security reporting](SECURITY.md)
