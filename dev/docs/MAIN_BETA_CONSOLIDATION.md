# Main/Beta consolidation – inventory (initial, incomplete)
Reference Main: 994bea7567a51dc80c7827abcc03a2079ffa91f3 (comparison snapshot). Preserve Main UI, communication, NVM and validation. Do not merge entire Dev branch.
 
| Function / source | Main state | Dependency / integration | Validation |
|---|---|---|---|
| Guided Auto AFE / feature/auto-calibration-dpi520 | New module | guided-auto-afe.js, guided.js, guarded app API; opt-in, manual pressure references | pending |
| Automatic sensor calibration / same branch | New module | auto-calibration.js, pressure-controller.js, app.js; guarded existing NVM paths | pending |
| DPI 520 / PACE 5000/6000 / same branch | New drivers | pressure-controller.js; confirmed instrument limits and independent safety | pending hardware |
| Automatic pressure verification and logging / same branch | New modules | automatic-pressure-test.js, automation-entry.js, archive adapters | pending |
| CTS / temperature and combined workflows / same branch | New modules | temperature-controller.js, climate-automation.js, guarded app and archive APIs | pending hardware |
| Guided redesign / ui-ux-redesign | Main ahead by 181 commits at comparison; branch ahead by 50 | inspect guided capture spans, fit automation, personal profile, thermal visibility, archive improvements; retain Main CSS | pending per-feature diff |
| Bridge diagnostic variants / bridge-v2-* | V2 already exists in Main | compare residual diagnostic changes, do not disable current functionality or restore obsolete measurement code | pending |
| PTC/EOC / experimental/ptc-temperature-afe | Main already loads integrated PTC/EOC scripts | inspect residual differences; keep existing functionality | pending |
| integration/ptc-eoc-beta, dev/digital-pressure-display | zero ahead at comparison | no unique commits found in these comparisons | ancestry only |
| Validation Center / docs/validation-center | separate branch | documentation only, verify current Main links | pending |

This is not an exhaustive inventory: 91 branch names were returned; remaining historical feature/fix branches require ancestry and semantic comparison. No branches are to be deleted yet.

## Lifecycle
The feature registry is pure and has no DOM, timers, hardware access, or automatic module loading. It stores only explicit true flags, rejects unknown IDs and cyclic dependencies. Master off makes all feature checks false without deleting preferences. The next stage must add lifecycle adapters, busy-state gating, cleanup and guarded lazy loading. The registry alone does not enforce module isolation and is not yet wired into the application. No experimental module should be considered available based on this change.

## Release
User requests a directly accessible test build. Publish an isolated preview first if production regression/isolation is not established. Merge into Main only once stable paths are verified, new flags are default off, and failure cases and rollbacks have been tested. Actual hardware validation must be performed at a supervised bench with independent pressure/temperature safety; distinguish simulated and real hardware evidence. Do not claim completion or archive branches until the inventory and validation are complete.
