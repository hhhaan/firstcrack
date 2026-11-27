# Production XLS validation

The desktop importer uses Calamine 0.38 to decode binary XLS, then
`parseCropsterWorkbook` to validate and convert the workbook. Literal localized
labels come from cells in the 30 pinned public XLS samples. Production code
contains no Artisan parser source.

Run the real binary decoder before the converter integration test:

```sh
export CROPSTER_VALIDATION_DIR="$HOME/Documents/outputs/first-crack-cropster-validation"
cargo test --manifest-path src-tauri/Cargo.toml --lib cropster_workbook::tests::decode_public_samples -- --ignored
pnpm exec vitest run src/features/import-cropster
```

The first command writes `production-decoded/*.json` locally. The integration
test checks all 30 decoded files against original source cells and writes
reviewable batch payloads to `production-converted/*.json`. The existing local
`converted/*.source.json` and `*.expected.json` are validation inputs only.
Ordinary CI uses project-authored synthetic data, including a small binary XLS;
third-party sample workbooks are not redistributed.

Verified: 108,081 independent readings, 105 original comment rows, and 15,812
BT-aligned points. Korean PR-2801 has 268 BBP samples and 580 roast samples;
FC remains 477 s / 192.8°C. Its BBP archive has actual Charge offset 268 s,
with observed sample span `bbp_seconds = 267`.

Only PR identity and date columns are required for summary import. Omitted
weights remain unknown in preview; persistence uses the existing 0 g sentinel
with a visible warning. Summary-only batches need no fabricated curve.
Multiple summary rows are supported when there are no unlinked curve sheets.
Unknown layouts, missing BT, negative-only BT, duplicate times and channel
timestamps outside the BT timeline fail explicitly. Shorter channels retain
null gaps without forward filling. Curve units are independently converted;
operator gas/airflow comments remain observations without applied controls.

Excel dates carry no timezone. Conversion uses the importing computer's local
timezone and shows that assumption. This path still requires desktop runtime
verification on each supported operating system.
