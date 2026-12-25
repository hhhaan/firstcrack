# Bean inventory

Bean inventory lets a user add a named green-bean lot with a starting stock in kilograms, then find that lot and its stock again from the list.

## Sub-features

- `beans-open` opens Bean Inventory from the sidebar.
- `beans-create` saves a lot name and a stock weight from the Add bean dialog.
- `beans-reopen` leaves the list, comes back through the sidebar, and shows the same stock.

## How to get to it (user POV)

- Choose `Bean Inventory` in the sidebar.

## Driving it with verify-fc

Preconditions:

- `verify-fc doctor` has passed.
- No lot is named `Verify Lot`. The stand-in account starts empty, so this holds after `launch`.

- **Open inventory.** Choose `Bean Inventory`. `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive beans` clicks `nav-beans`. The heading reads `Bean Inventory`. The inventory is empty, so the page is the form `bean-form` with the heading `Add your first bean`. There is no header button until a bean exists; after that `beans-add-lot` (`Add bean`) opens the same fields in the dialog `add-bean-modal`.
- **Enter the lot.** Type the name and the stock. The command fills `bean-form-name` with `Verify Lot` and `bean-form-stock` with `5`. `Name` and `Amount received` are wired to their inputs, but use the test ids. The preview row on the right follows what you type.
- **Save.** Choose `Add bean` (`bean-form-submit`). The form gives way to the list and the new bean opens in the side panel. The stand-in store has a row named `Verify Lot` whose stock is 5000 grams.
- **Confirm from the list.** Open Dashboard, then Bean Inventory again. The row `bean-list-item-<id>` contains `Verify Lot` and its `data-stock-kg` is `5.00`.
- **Reopen the lot.** Choose that row. `bean-current-stock` contains `5.00kg`.
- **Proof.** The command writes `proof/beans/01-form-filled.png` (the filled form), `02-lot-in-list.png`, `03-lot-reopened.png`, matching `.aria.txt` files, and `side-effect.json` with `stockGrams: 5000`.

## Gotchas

- A list in place of the form is not proof. Reopen the lot from the list after visiting Dashboard.
- Stock is typed in kilograms and stored in grams. `5` becomes `5.00` on the row and `5.00kg` in the detail. Do not assert `5kg`.
- Origin, region, process and variety fill themselves from the name (`Ethiopia Guji Washed`). `Verify Lot` names none of them, so they stay empty. Bag size is not asked and saves as 5000 grams.
- Choosing the row of the open bean closes the panel. Hide, delete, edit and stock adjustment are in the panel's `More` menu.
- The stand-in `MockDb.seedBean` turns a null origin into `Ethiopia` and a null `cost_per_kg` into `20000`. A detail that shows Ethiopia and $20,000 /kg after this recipe did not come from the fields the drive filled.
- The name is required. An empty name keeps the dialog open.
- `side-effect.json` is the in-memory stand-in, not a row in the hosted database. Do not look for `Verify Lot` in Supabase.
- Run this only against the instance `launch` started. A second account or a live sidecar is out of scope for this recipe.
