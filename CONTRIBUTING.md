# Contributing to Kill Screen Arcade

Bug reports, cabinet compatibility notes, documentation fixes, and code improvements are welcome. Please submit changes through a pull request from your own fork. Maintainers review and merge changes into `main`.

## Report a problem

Search [existing issues](https://github.com/Emissary-Systems/KillScreenArcade/issues) first. Include steps to reproduce the problem, what you expected, and what happened. For display or input issues, include your browser, screen resolution, rotation, and joystick or encoder model. Remove personal paths and credentials from screenshots and logs.

## Submit a pull request

1. [Fork the repository](https://github.com/Emissary-Systems/KillScreenArcade/fork), clone your fork, and create a branch from the latest `main` with a descriptive name such as `fix/seat-flip`.
2. Run `npm start` on Windows with Node.js 24 or newer. Open [the local launcher](http://127.0.0.1:17380/). You can use the demo library without ROMs.
3. Keep each change focused. For UI changes, try a portrait viewport, flip seats, and check that you can navigate without a mouse. Test with a joystick if available.
4. Review your diff, commit your changes, and push the branch to your fork. Keep ROMs, BIOS files, downloaded media, API keys, `config.local.json`, and the `data/` directory out of commits.
5. Open a [pull request](https://github.com/Emissary-Systems/KillScreenArcade/compare) from your branch into `Emissary-Systems/KillScreenArcade` on `main`. Explain what changed and why, link any related issue, and describe what you tested and what remains untested. Include screenshots for visible changes.

Push follow-up commits to the same branch to address review feedback. GitHub will update the pull request automatically.

Please contribute only work you have permission to share under the [MIT license](LICENSE).
