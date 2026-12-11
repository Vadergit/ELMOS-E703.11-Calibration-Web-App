# Repository instructions

Read [README.md](README.md) and [DEVELOPMENT.md](DEVELOPMENT.md) before making changes.

## Required preview navigation

For every new standalone feature preview, experiment or test page, register its direct link in the Main app's existing central registry, `#newFeaturesLinks` in `index.html`, in the same delivery. Show this registry only in Settings → Neue Features · DEV / Beta; never duplicate it in guided Home or the classic sidebar. Keep normal connection and diagnosis tools in their existing locations. Maintain one source of truth, never only give a chat URL. Use stable URLs, title, short purpose, actual version/status and required firmware or safety constraints; no dead links. If a feature is part of a DEV app rather than a standalone page, link to its actual test entry point. Keep experimental runtime isolated; Main's preview link is not approval to merge the feature into stable calibration. Explicit user approval and required tests precede production integration. Remove stale/duplicate preview entries on promotion. Increase appropriate version numbers, preserve existing safety gates and connection ownership, verify navigation and target paths, report unverified deployment and hardware tests. Never claim a Pages or hardware pass without evidence.

Use Swiss German spelling for German UI and documentation.
