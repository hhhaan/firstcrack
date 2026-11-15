# Profiles

Profiles is the library of roast profiles. On an account with none, it offers to create the first one and does not show a load error.

## Sub-features

- `profiles-open` opens Profiles from the sidebar.
- `profiles-empty` shows the empty copy, a zero count, and the create actions.

## How to get to it (user POV)

- Choose `Profiles` in the sidebar.

## Driving it with verify-fc

Preconditions:

- `verify-fc doctor` has passed.
- The stand-in account has no profiles.

- **Open profiles.** Choose `Profiles`. `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive profiles` clicks `nav-profiles`. `nav-profiles` has `aria-current="page"`.
- **Empty state.** The heading reads `Roast Profiles`. The subtitle reads `0 profiles`. The page reads `No profiles yet`. Both `New Profile` and `Create your first profile` are visible buttons.
- **Proof.** The command writes `proof/profiles/01-empty-profiles.png`, `01-empty-profiles.aria.txt`, and `result.json`.

## Gotchas

- A load failure reads `Failed to load profiles. Please try again.` That is not the empty state.
- `New Profile` and `Create your first profile` are two buttons. Seeing one does not prove the empty library; the empty copy and `0 profiles` do.
- This drive does not create a profile. Creating one is a separate journey and is not verified by opening the empty page.
- There is no `/profiles` route.
