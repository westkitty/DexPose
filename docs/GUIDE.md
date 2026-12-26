# User guide

## Add an approved character

DexPose never approves a character. You record the approval in a manifest, and DexPose checks it. Put `manifest.json` in the same folder as the approved images:

```json
{
  "schemaVersion": 1,
  "kind": "dexpose.identity-manifest",
  "synthetic": false,
  "displayName": "Character name",
  "identity": {
    "id": "character-id",
    "anatomy": "human",
    "approvalEventId": "approval-2026-01",
    "approvedRevision": 1,
    "referenceHashes": ["<sha-256 of front.png>"],
    "locks": ["Scar under the left eye"],
    "forbiddenChanges": ["remove the scar"]
  },
  "approval": {
    "status": "approved",
    "eventId": "approval-2026-01",
    "revision": 1,
    "approvedAt": "2026-01-15T12:00:00Z",
    "approvedBy": "Your name"
  },
  "references": [
    {
      "file": "front.png",
      "sha256": "<sha-256 of front.png>",
      "anatomy": "human",
      "view": "front",
      "licenseStatus": "owned",
      "attribution": "Your name"
    }
  ]
}
```

Get a checksum with `shasum -a 256 front.png`. Then choose **Choose character → Add an approved manifest**, or run:

```sh
node src/cli.ts import-identity /path/to/manifest.json
```

- `anatomy` is `human`, `canine`, `feline`, `quadruped` or `other`.
- `view` is `front`, `three-quarter`, `side`, `back`, `high`, `low` or `unspecified`.
- `licenseStatus` is `public-domain`, `owned`, `redistributable`, `reference-only` or `unknown`.
- Set `synthetic` to `true` only for made-up examples. It turns off the privacy protection for that character.

To change an approved character, increase the revision in both places and import the new manifest. Any other change to the manifest or images stops the character from verifying.

## Read a packet

| File | Contents |
| --- | --- |
| `packet.json` | The composition, references, credits, checks and prompt |
| `packet.md` | The same information for people |
| `assets/` | Images whose license allows sharing |
| `checksums.sha256` | A checksum for every other file |

A packet is **canonical** when an approved, verified character is selected. Otherwise it is a **study**. Images with restricted or unknown rights are linked, not included.

Check a packet without a network connection:

```sh
node src/cli.ts verify-packet path/to/packet.zip
```

When you open a packet from someone else, its rights claims are not trusted. New references are marked **Rights unknown**.

## Connect an agent

The agent tools run over standard input and output, so no port is opened. Replace the path with your own.

**Claude Code**

```sh
claude mcp add dexpose -- node /path/to/DexPose/src/cli.ts mcp
```

**Codex**, in `~/.codex/config.toml`:

```toml
[mcp_servers.dexpose]
command = "node"
args = ["/path/to/DexPose/src/cli.ts", "mcp"]
```

**Antigravity** and other clients that support local MCP servers: use the command `node` with the same two arguments. This has not been tested with Antigravity.

| Tool | Purpose |
| --- | --- |
| `dexpose_status` | Providers and privacy settings |
| `search_references`, `get_reference` | Find references, their other views and matching depth maps |
| `list_compositions`, `validate_composition` | Read and check compositions |
| `list_packets`, `get_packet` | Read exported packets after their checksums are verified |

Agents can use the online gallery only while you have it turned on. What an agent reads may be sent to its provider, so private characters are withheld until you allow them under **Privacy**.

## Render with ComfyUI

This is optional and runs from the command line. ComfyUI has to be running on the same computer.

1. Export your workflow from ComfyUI in API format.
2. Replace the values you want DexPose to fill: `{{prompt}}`, `{{negative}}`, `{{image:pose}}`, `{{image:depth}}`, `{{image:expression}}`, `{{image:costume}}`, `{{image:style}}`, `{{image:identity-1}}`.
3. See what would be sent. Nothing is sent yet.

   ```sh
   node src/cli.ts render-plan <packet-id> workflow.json
   ```

4. Approve that exact plan by its digest.

   ```sh
   node src/cli.ts render <packet-id> workflow.json --approve <digest>
   ```

DexPose reads each image back from ComfyUI and checks that the job really used it. The result goes to `workspace/renders/` as a draft. Record your continuity check with `review-render <render-id> accept` or `reject`. A render never becomes canonical.

## Back up and restore

```sh
node src/cli.ts backup dexpose-backup.zip
node src/cli.ts restore dexpose-backup.zip /path/to/empty-folder
```

The backup leaves out your original character images and lists their folders so you can back those up yourself. Restoring turns online references and private agent access off.

## Known limits

- The search guard matches names, project titles and runs of words from your notes. It cannot recognize a private idea you describe in other words.
- The online gallery covers human figures only. Use the built-in dogs and cats, or import your own.
- Gallery results in suggestive categories are hidden, and the count is shown.
