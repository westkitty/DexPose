# DexPose

A workbench for composing reference packets for recurring characters. It runs on your computer and works with any image generator.

Character, pose, camera, expression, costume, style and depth each have their own slot. DexPose checks that they agree, then exports one packet with the prompt, credits, checksums and every image you are allowed to share.

![DexPose with a character, a pose and its matching depth map](docs/images/workbench.png)

## Start

You need [Node.js](https://nodejs.org/) 24.3 or later.

```sh
npm ci
npm start
```

This opens the workbench in your browser. The address contains a private session key, so use the full address that is printed in the terminal.

## What you can do

- **Find references.** Search the built-in human, dog and cat mannequins, import your own images, or turn on the online [AI Pose Gallery](https://ai-pose-gallery.anhao.app/).
- **Use approved characters.** Add a manifest for a character you have approved. DexPose checks the approval and every image checksum each time it uses them.
- **Catch conflicts.** It stops you exporting a depth map from another pose or camera, a human pose on a dog, an image in the wrong slot, or a change the character's rules forbid.
- **Compare camera views.** Switch the pose, camera and depth map to another view together.
- **Export a packet.** You get JSON, Markdown, images and a checksum list. The same content always gives the same digest.
- **Connect an agent.** Claude Code, Codex and other MCP clients can search, validate and read packets. They cannot change anything.

## Privacy

- The service listens only on `127.0.0.1` and needs a session key.
- Online references are off until you turn them on. The Privacy button lists every request made.
- When they are on, your search words go to the gallery. Searches containing a character's name, their private notes or a project title are stopped first.
- Your character images stay where they are. DexPose opens them read-only and does not copy them, unless you choose to include them in a packet.
- Agents cannot read compositions or packets for private characters unless you allow it.
- Your work is stored in `workspace/`, which Git ignores. Set `DEXPOSE_WORKSPACE` to use another folder.

## Keyboard

| Key | Action |
| --- | --- |
| `/` | Search references |
| Arrow keys | Move through results |
| Enter | Show details |
| `U` | Use the selected reference |
| Command-S or Control-S | Save |

## Documentation

| File | Use |
| --- | --- |
| [User guide](docs/GUIDE.md) | Characters, packets, agents, ComfyUI and backups |
| [Architecture](docs/ARCHITECTURE.md) | How the code is organized and what it protects |
| [Implementation plan](docs/DEXPOSE_PLAN.md) | The original plan and phase gates |
| [Project state](PROJECT_STATE.md) | What is done and what is left |
| [Feature matrix](FEATURE_MATRIX.md) | Each capability and how it was verified |
| [Evidence](EVIDENCE.md) | Commands, environments and results |
| [Contributing](CONTRIBUTING.md) | How to propose a change |
| [Security](SECURITY.md) | Reporting a vulnerability |
| [Deployment](docs/DEPLOYMENT.md) | Publishing the synthetic demo |
| [GitHub Projects](docs/GITHUB_PROJECTS.md) | Optional project board |
| [Release checklist](.github/RELEASE_CHECKLIST.md) | Checks before and after a release |

## License

The code is under the [MIT license](LICENSE). The images in `fixtures/` are original and [public domain](fixtures/LICENSE.md). Images from the online gallery keep their own licenses, and most cannot be redistributed.
