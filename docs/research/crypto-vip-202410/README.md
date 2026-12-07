October 2024 is a reused out-of-time diagnostic. The overlap receipt documents earlier project validation on these dates.

Run from the repository root with Node 24 and the repo tsx installation:

```sh
D=docs/research/crypto-vip-202410
C=/tmp/hashibot-202410
python "$D/assemble.py" "$C" --fetch
node --import tsx "$D/run.mjs" "$C" > "$C/scanner.json"
node --import tsx "$D/score.mjs" "$C" > "$C/scored.json"
python "$D/regimes.py" "$C" > "$D/regimes.json"
```

With the 40 ZIPs and official .CHECKSUM files staged locally, omit --fetch. The assembler records each archive hash, UTC coverage, row count and schema in manifest.json. Preserve that manifest beside the output. October funding-rate ZIPs require verified mark_price columns for funding-adjusted results. Otherwise both cost arms exclude funding and label this explicitly.

The October funding ZIPs contain rates, calculation timestamps and intervals, but no mark prices. This frozen score therefore uses only modeled trading costs (8 or 15 bps per side); it does not silently treat funding as zero. No executable bid/ask prices or hosted delivery are modeled.
