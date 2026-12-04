# Cosmos Memory

[繁體中文](README.md) · [Source Skill installation](docs/user/INSTALL_SKILL_FROM_SOURCE.md#english) · [Package installation](docs/user/INSTALL_MACOS_ARM64.md#english) · [Build from source](docs/developer/MACOS_ARM64_BUILD.md#english) · [Synthetic-data demo](docs/demo/QUICK_DEMO.md#english) · [Source file list](PUBLIC_FILES.txt)

Cosmos Memory keeps project knowledge, decisions, and tasks in local SQLite. Each memory has a source, project, and review status. The workspace Skill saves and retrieves context. Desktop organizes and backs up memories and shows their relationships in a 3D view.

This source tree contains code, tooling, and synthetic tests. On Apple Silicon macOS, you can [install the Skill from source](docs/user/INSTALL_SKILL_FROM_SOURCE.md#english) using your own Python 3.12 and SQLite with FTS5. This route was verified with Python 3.12.9 and needs no bundled Python, Desktop app, or cloud service. To try Desktop or a package with a bundled runtime, use the [build guide](docs/developer/MACOS_ARM64_BUILD.md#english) to build locally from pinned official dependencies.

## Three local build modes on Apple Silicon

| Mode | First use |
| --- | --- |
| **Desktop Only** | Open the app, choose a location, enter a project name, and approve store creation. |
| **Skill Only** | Create or select a compatible store with the bundled tool, attach it, and open the installation directory as an agent workspace. |
| **Complete** | Explicitly attach Desktop and the Skill to the same store and use either the app or an agent workspace. |

All three modes share the same core and data format. The build tools check the [source lock](release/source.macos-arm64.json) and the [dependency lock](release/dependencies.macos-arm64.json). Local builds use ad hoc signatures for evaluation and testing.

## Demo

Use Complete to create a disposable synthetic store, save one sourced private draft through the official Skill, and see it in the Desktop list and 3D universe. Positions are illustrative and lines show saved relationships. [Hands-on walkthrough](docs/demo/QUICK_DEMO.md#english)

![Archived local.12 R2 walkthrough using synthetic data](docs/demo/local12-r2/walkthrough.gif)

The recording shows the historical local.12 R2 app with synthetic data. [Recording provenance and scope](docs/demo/local12-r2/README.md#english)

## AI connections and data control

| Client | Connection |
| --- | --- |
| Codex | Native workspace Skill for saving and reading memories. |
| Claude Desktop | Local stdio MCP within the project scope you approve. |
| Google Antigravity | Native workspace Skill with verified read-only access to brief metadata. |
| Gemini chat | Optional self-hosted HTTPS MCP. |

You choose the data and projects available to each AI client. SQLite is stored locally and is unencrypted. Saved drafts remain marked for review. Positions in the 3D view are illustrative, and lines represent saved relationships.

## License

Cosmos Memory's original code is available under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for attribution and the [brand policy](BRAND_POLICY.md) for brand and logo scope. External components retain their own [licenses and notices](THIRD_PARTY_NOTICES.md).

[Security reporting](SECURITY.md#english) · [Contributing](CONTRIBUTING.md#english)
