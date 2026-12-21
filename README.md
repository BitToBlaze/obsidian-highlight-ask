# Highlight Ask

[简体中文](README.zh-CN.md) · English

Highlight Ask uses Obsidian’s built-in highlight colors to organize questions, answers, and personal annotations into sidebar cards. Click a highlight in your note to find its card. No other highlighting plugin is required.

![Pour-over tasting notes with a blue answered question, two yellow annotations and a purple pending question in the sidebar](docs/images/en/overview.png)

Try the [pour-over tasting notes](examples/en/Pour-over%20tasting%20notes.md). Download the raw Markdown file and place it in a vault with Highlight Ask enabled. It contains two Q&A cards and two independent annotations.

## Installation

| What you want to do | Download | Requirements |
|---|---|---|
| Review highlights, annotate passages, and manage Q&A cards | [Highlight Ask plugin files](https://github.com/BitToBlaze/obsidian-highlight-ask/releases/latest) | Obsidian desktop 1.14.4 or later |
| Scan a note in Codex, suggest questions, and save answers | [obsidian-ask skill 0.1.2 (ZIP)](https://github.com/BitToBlaze/obsidian-highlight-ask/releases/download/skill-0.1.2/obsidian-ask-0.1.2.zip) | Codex and Node.js (22 or later recommended) |

You can use the plugin and the skill independently. With both installed, the sidebar shows answers saved by the skill. Links from Codex to source cards require the plugin to be enabled in the relevant vault.

### Install the Highlight Ask plugin

1. Under **Assets** on the plugin release page, download `main.js`, `manifest.json`, and `styles.css`. Put all three files directly in `.obsidian/plugins/highlight-ask/` in your vault.
2. In Obsidian, open **Settings → Community plugins**, refresh the list, and enable **Highlight Ask**. If you used `obsidian-highlight-qa`, disable that version first to avoid loading both plugins.

### Install the obsidian-ask skill

1. Extract the `obsidian-ask` folder into `~/.agents/skills/`. Check that `~/.agents/skills/obsidian-ask/SKILL.md` sits alongside `highlight-qa.cjs` and the `agents/` folder. If you have a previous installation, update it in place.
2. Open the workspace containing your note in Codex. Try `$obsidian-ask Scan "Reading notes.md" and list pending questions first.` Replace the filename with yours. If the skill is missing, restart Codex and check the [Codex skill directories](https://developers.openai.com/codex/skills/).

## Usage

**Before you start**, opening a note with the sidebar visible can change the file. The plugin automatically adds card numbers and records for new purple, blue, and yellow highlights. These Markdown comments sync with your note and remain after you disable or uninstall the plugin. Try a copy of the sample note first.

1. In the command palette, run **Open Highlight Ask**.
2. Select a passage in your note and choose **purple** from the highlight colors in Obsidian’s formatting menu. Enter your question and answer on the sidebar card, or leave them blank and ask `obsidian-ask` in Codex to suggest a question later.
3. To record a personal thought, select another passage and choose **yellow** from the same menu. Write your note on the annotation card.
4. To ask a follow-up, finish editing, select text on a card, right-click, and choose **Follow-up**.

Use purple for pending questions. When `obsidian-ask` saves an answer, it turns the highlight blue. Saving an answer manually in the sidebar keeps the existing color. Choosing yellow on an existing purple or blue highlight adds an annotation and preserves the original Q&A and its color.

**Yellow and plain highlights can look alike in the default theme.** Choose yellow explicitly to create an annotation. A plain highlight (`==text==`) creates no card.

### From a highlight to a follow-up

The demo starts with an unmarked note. Highlight “change only the grind size” in purple and enter a question in the sidebar. Once the answer appears, select “pour timing” in the answer, right-click, and choose **Follow-up**. The downloadable example already includes the first answer, so you can start with the follow-up.

![Selecting a passage, asking a question, reviewing the answer and quoting it in a follow-up in Obsidian](docs/images/en/walkthrough.gif)

The animation shows only the Obsidian window. Both sample answers were written in advance and saved using the `obsidian-ask` tool. To get answers to your own questions, invoke the skill in Codex.

### Search and filter

Search for “grind” to find matching highlights, questions, answers and annotations. Clear the search and choose **Annotation** to see only your own notes.

<details>
<summary>See the results for “grind”</summary>

![Search results for grind with one Q&A card and two annotations](docs/images/en/search.png)

</details>

<details>
<summary>Show only the two annotations</summary>

![The Annotation filter displays two personal notes while all highlights remain visible in the document](docs/images/en/annotations.png)

</details>

## Interface and answer languages

The plugin follows Obsidian’s language setting. It uses Simplified or Traditional Chinese for the corresponding Chinese settings and English for other languages. Switching from Chinese to English changes labels such as `Q3·原文` to `Q3·Highlight`. Card numbers, original passages, annotations, questions, and saved answers stay intact.

The skill follows your language preference in the prompt or, by default, the language you use in your Codex conversation. For example, try `$obsidian-ask Answer the questions I wrote in "Reading notes.md" in English.` This works independently of Obsidian’s interface language.

## Your notes and data

Questions, answers, and annotations are stored in `%%hqa:…%%` comments in the original Markdown file. These comments are unencrypted and travel with the file when you share it.

Removing a highlight in the editor keeps the passage and deletes its associated Q&A, follow-ups, and annotations. You can undo that edit to recover the cards. Splitting a highlight across lines or leaving its markup incomplete may temporarily hide the card. The plugin keeps its record. Restore the single-line highlight to see it again. Leave the record comments intact.

### File access when saving notes

To prevent simultaneous writes to the same note, the plugin and companion tool each create a temporary lock directory (`.highlight-qa-….lock`) next to the actual note file when saving. If a symbolic link points to a file outside the vault, the lock directory may also be outside the vault. The companion tool also creates a temporary file next to the target file when writing changes.

### Network access and optional AI services

Highlight Ask’s local features require no additional account or payment. The plugin does not call AI services automatically. When you view or search answers, the plugin uses Obsidian to render Markdown. If an answer embeds resources such as remote images, Obsidian may request them from the sites specified in the answer. A search can trigger these requests even when the card is collapsed.

The `obsidian-ask` skill runs only when you invoke it. Codex then reads the specified note and writes questions and answers back to it as you work. Account requirements, network use, and costs depend on your Codex configuration and model provider.

Scan results can include surrounding text, existing Q&A, personal annotations, and links containing absolute file paths. Annotations do not generate questions on their own, but their contents may reach your model provider as part of the conversation. Check sensitive content before invoking the skill and review file paths before sharing chats or links.

## Build from source

Run `npm ci` and then `npm run package` in the repository root. Packaging uses `tar.exe` on Windows and requires `zip` on macOS and Linux.

Both archives appear in `dist/`. Their filenames use `version` for the plugin and `skillVersion` for the skill, both in `package.json`. The source directory `skill/` contains the instructions and configuration. The build generates the required script.

### Release builds and verification

The plugin and skill have separate releases in this repository. Each tag triggers the [release workflow](.github/workflows/release-build.yml) for that product.

| Product | Tag | Release attachments | GitHub Latest |
|---|---|---|---|
| Highlight Ask | `x.y.z` matching `manifest.json` and `package.json` | `main.js`, `manifest.json`, `styles.css` | Set to this release |
| obsidian-ask | `skill-x.y.z` matching `skillVersion` in `package.json` after removing the prefix | `obsidian-ask-x.y.z.zip` | Unchanged |

After the tests pass and GitHub generates the build attestations, extract the `release-<tag>-<attempt>` artifact. The plugin build also produces a separate desktop ZIP for manual installation. Keep that ZIP off both releases.

Review the GitHub CLI command in the workflow summary. Run it from the extracted release directory only when ready to publish. After publishing the skill, update the download link in both READMEs to point to `releases/download/skill-x.y.z/obsidian-ask-x.y.z.zip` in this repository.

To verify downloaded files from these builds, use the commands for the product you downloaded. Replace `<version>` with its numeric version.

```sh
gh attestation verify main.js --repo BitToBlaze/obsidian-highlight-ask --source-ref "refs/tags/<version>"
gh attestation verify styles.css --repo BitToBlaze/obsidian-highlight-ask --source-ref "refs/tags/<version>"
gh attestation verify "obsidian-ask-<version>.zip" --repo BitToBlaze/obsidian-highlight-ask --source-ref "refs/tags/skill-<version>"
```

## License

Highlight Ask and the companion skill are available under the [MIT license](LICENSE). You may use, modify, and distribute them, including commercially. Include the copyright and permission notices with copies or substantial portions of the software.

Third-party dependencies retain their respective licenses. Their notices are included at the end of `main.js` and `highlight-qa.cjs`.

---

**BitToBlaze**\
Bit by bit, a spark becomes a blaze.\
用技术，让事半功倍。
