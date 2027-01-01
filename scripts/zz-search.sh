# A search on a check branch: never fails, so that no issue is opened; the results are in soak/.
mkdir -p soak
F=packages/store-pglite/src/premises-under-deletion.prop.test.ts
S=${SOAK_SHARD%%/*}
if [ "$S" = 1 ]; then
  PROP_SEED=168101 PROP_PATH=4 PROP_RUNS=1 pnpm exec vitest run --maxWorkers=1 $F > soak/seed-168101.txt 2>&1
  PROP_SEED=404513844 pnpm exec vitest run --maxWorkers=1 $F > soak/seed-404513844.txt 2>&1
fi
END=$(($(date +%s) + 2400))
for i in 1 2 3 4; do
  (
    n=0
    while [ "$(date +%s)" -lt $END ]; do
      n=$((n + 1))
      PROP_SEED=$((GITHUB_RUN_NUMBER * 100000 + S * 10000 + i * 1000 + n)) pnpm exec vitest run --maxWorkers=1 $F > soak/run-$i-$n.txt 2>&1 || echo "FAILED run-$i-$n" >> soak/failed.txt
    done
  ) &
done
wait
echo "runs: $(ls soak/run-* | wc -l), failed: $(cat soak/failed.txt 2>/dev/null | wc -l)"
cat soak/failed.txt 2>/dev/null
grep -h "Tests " soak/seed-*.txt
exit 0
